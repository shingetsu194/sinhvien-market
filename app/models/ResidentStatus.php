<?php

namespace App\Models;

use Core\Model;

/**
 * "Cư dân KTX" or "Ngoài KTX", read from the bed the dormitory office assigned, never from the
 * address a student typed into their profile (that field is self-declared and unchecked).
 *
 *   resident  an active bed allocation covers today;
 *   pending   no bed today, but a residence application is submitted, under review or approved
 *             and not yet over (shown to the student themself; to others they live outside);
 *   outside   neither.
 *
 * Other users only ever see the building, never the room.
 */
class ResidentStatus extends Model
{
    public const RESIDENT = 'resident';
    public const PENDING = 'pending';
    public const OUTSIDE = 'outside';

    /** Application states that mean "waiting for a bed". */
    public const WAITING_APPLICATIONS = ['submitted', 'under_review', 'approved'];

    /**
     * The signed-in student's own status, with room and end date.
     *
     * @return array{status:string, buildingName:?string, buildingCode:?string, roomNumber:?string, until:?string}
     */
    public function forUser(int $userId): array
    {
        $bed = $this->queryOne(
            "SELECT b.name AS building_name, b.code AS building_code, r.room_number, a.end_date
             FROM residence_bed_allocations a
             JOIN residence_beds bd ON bd.id = a.bed_id
             JOIN residence_rooms r ON r.id = bd.room_id
             JOIN residence_floors f ON f.id = r.floor_id
             JOIN residence_buildings b ON b.id = f.building_id
             WHERE a.user_id = ? AND a.status = 'active' AND CURDATE() BETWEEN a.start_date AND a.end_date
             ORDER BY a.start_date DESC
             LIMIT 1",
            [$userId]
        );
        if ($bed !== null) {
            return [
                'status' => self::RESIDENT,
                'buildingName' => (string)$bed['building_name'],
                'buildingCode' => (string)$bed['building_code'],
                'roomNumber' => (string)$bed['room_number'],
                'until' => (string)$bed['end_date'],
            ];
        }

        $marks = implode(',', array_fill(0, count(self::WAITING_APPLICATIONS), '?'));
        $waiting = $this->queryOne(
            "SELECT id FROM residence_applications
             WHERE user_id = ? AND status IN ({$marks}) AND end_date >= CURDATE()
             LIMIT 1",
            [$userId, ...self::WAITING_APPLICATIONS]
        );
        return [
            'status' => $waiting !== null ? self::PENDING : self::OUTSIDE,
            'buildingName' => null,
            'buildingCode' => null,
            'roomNumber' => null,
            'until' => null,
        ];
    }

    /**
     * Building of every given user who lives in the dormitory today, in one query, for lists
     * that show a badge per seller.
     *
     * @param list<int|string> $userIds
     * @return array<int, string> user id => building name (residents only)
     */
    public function buildingsFor(array $userIds): array
    {
        $ids = array_values(array_unique(array_filter(array_map('intval', $userIds), static fn (int $id): bool => $id > 0)));
        if ($ids === []) {
            return [];
        }
        $marks = implode(',', array_fill(0, count($ids), '?'));
        $rows = $this->query(
            "SELECT a.user_id, b.name AS building_name
             FROM residence_bed_allocations a
             JOIN residence_beds bd ON bd.id = a.bed_id
             JOIN residence_rooms r ON r.id = bd.room_id
             JOIN residence_floors f ON f.id = r.floor_id
             JOIN residence_buildings b ON b.id = f.building_id
             WHERE a.user_id IN ({$marks}) AND a.status = 'active' AND CURDATE() BETWEEN a.start_date AND a.end_date
             ORDER BY a.start_date ASC",
            $ids
        );
        $map = [];
        foreach ($rows as $row) {
            $map[(int)$row['user_id']] = (string)$row['building_name']; // latest start wins
        }
        return $map;
    }

    /**
     * Public fields for another user (seller, chat partner): resident or not, and the building.
     *
     * @param array<int, string> $buildings result of buildingsFor()
     * @return array{resident:bool, building:?string}
     */
    public static function publicFields(int $userId, array $buildings): array
    {
        return isset($buildings[$userId])
            ? ['resident' => true, 'building' => $buildings[$userId]]
            : ['resident' => false, 'building' => null];
    }
}
