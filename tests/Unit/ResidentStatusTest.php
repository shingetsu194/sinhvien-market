<?php

namespace Tests\Unit;

use App\Models\ResidenceOperations;
use App\Models\ResidentStatus;
use Config\Database;
use PHPUnit\Framework\TestCase;

/**
 * "Cư dân KTX" / "Chờ xếp phòng" / "Ngoài KTX" comes only from the bed the dormitory office
 * assigned (and, for the student themself, a pending application) – never from a typed address.
 */
class ResidentStatusTest extends TestCase
{
    private \PDO $db;
    private ResidenceOperations $operations;
    private ResidentStatus $status;
    private int $studentId;
    private int $otherStudentId;
    private int $managerId;
    private int $buildingId;
    private int $floorId;
    private int $roomId;
    private string $roomNumber;
    private int $bedId;

    protected function setUp(): void
    {
        parent::setUp();
        $this->db = Database::getInstance();
        $this->operations = new ResidenceOperations();
        $this->status = new ResidentStatus();
        $this->studentId = $this->createUser('student');
        $this->otherStudentId = $this->createUser('student');
        $this->managerId = $this->createUser('admin');

        $this->buildingId = $this->operations->saveResource('buildings', [
            'code' => 'RS-' . strtoupper(bin2hex(random_bytes(3))),
            'name' => 'Tòa Kiểm Thử',
            'status' => 'active',
        ]);
        $this->floorId = $this->operations->saveResource('floors', [
            'building_id' => $this->buildingId, 'floor_number' => 1, 'name' => 'Tầng 1',
        ]);
        $this->roomNumber = 'RS' . random_int(1000, 9999);
        $this->roomId = $this->operations->saveResource('rooms', [
            'floor_id' => $this->floorId, 'room_number' => $this->roomNumber,
            'room_type' => 'standard', 'capacity' => 2, 'status' => 'active',
        ]);
        $this->bedId = $this->operations->saveResource('beds', [
            'room_id' => $this->roomId, 'bed_number' => 'B1', 'status' => 'available',
        ]);
    }

    protected function tearDown(): void
    {
        $userIds = [$this->studentId, $this->otherStudentId, $this->managerId];
        $marks = implode(',', array_fill(0, count($userIds), '?'));
        $this->db->prepare(
            "DELETE e FROM residence_allocation_events e
             JOIN residence_bed_allocations a ON a.id = e.allocation_id
             WHERE a.user_id IN ({$marks})"
        )->execute($userIds);
        $this->db->prepare("DELETE FROM residence_bed_allocations WHERE user_id IN ({$marks})")->execute($userIds);
        $this->db->prepare("DELETE FROM residence_contracts WHERE user_id IN ({$marks})")->execute($userIds);
        $this->db->prepare("DELETE FROM residence_applications WHERE user_id IN ({$marks})")->execute($userIds);
        $this->db->prepare('DELETE FROM residence_beds WHERE id = ?')->execute([$this->bedId]);
        $this->db->prepare('DELETE FROM residence_rooms WHERE id = ?')->execute([$this->roomId]);
        $this->db->prepare('DELETE FROM residence_floors WHERE id = ?')->execute([$this->floorId]);
        $this->db->prepare('DELETE FROM residence_buildings WHERE id = ?')->execute([$this->buildingId]);
        $this->db->prepare(
            "DELETE FROM user_role_events WHERE user_id IN ({$marks}) OR actor_id IN ({$marks})"
        )->execute([...$userIds, ...$userIds]);
        $this->db->prepare("DELETE FROM user_roles WHERE user_id IN ({$marks})")->execute($userIds);
        $this->db->prepare("DELETE FROM student_profiles WHERE user_id IN ({$marks})")->execute($userIds);
        $this->db->prepare("DELETE FROM users WHERE id IN ({$marks})")->execute($userIds);
        parent::tearDown();
    }

    public function test_student_without_bed_or_application_is_outside(): void
    {
        // A typed dormitory address must not make anyone a resident.
        $this->db->prepare('UPDATE users SET dormitory_address = ? WHERE id = ?')
            ->execute(['Tòa A, phòng 203 (tự khai)', $this->studentId]);

        self::assertSame([
            'status' => ResidentStatus::OUTSIDE,
            'buildingName' => null,
            'buildingCode' => null,
            'roomNumber' => null,
            'until' => null,
        ], $this->status->forUser($this->studentId));
        self::assertSame([], $this->status->buildingsFor([$this->studentId]));
        self::assertSame(
            ['resident' => false, 'building' => null],
            ResidentStatus::publicFields($this->studentId, [])
        );
    }

    public function test_active_bed_makes_student_resident_and_others_only_see_the_building(): void
    {
        $start = date('Y-m-d', strtotime('-30 days'));
        $end = date('Y-m-d', strtotime('+300 days'));
        $contractId = $this->createResidenceContract($this->studentId, $start, $end);
        $this->operations->allocateBed($contractId, $this->bedId, $this->managerId, 'Xếp giường kiểm thử');

        $own = $this->status->forUser($this->studentId);
        self::assertSame(ResidentStatus::RESIDENT, $own['status']);
        self::assertSame('Tòa Kiểm Thử', $own['buildingName']);
        self::assertSame($this->roomNumber, $own['roomNumber']);
        self::assertSame($end, $own['until']);

        // One query for a list of sellers: only the resident is in the map.
        $buildings = $this->status->buildingsFor([$this->studentId, $this->otherStudentId, 0, -5]);
        self::assertSame([$this->studentId => 'Tòa Kiểm Thử'], $buildings);

        $public = ResidentStatus::publicFields($this->studentId, $buildings);
        self::assertSame(['resident' => true, 'building' => 'Tòa Kiểm Thử'], $public);
        self::assertArrayNotHasKey('roomNumber', $public, 'Other users must never see the room.');
        self::assertSame(
            ['resident' => false, 'building' => null],
            ResidentStatus::publicFields($this->otherStudentId, $buildings)
        );
    }

    public function test_waiting_application_is_pending_for_the_student_but_outside_for_others(): void
    {
        $applicationId = $this->createApplication(
            $this->studentId,
            date('Y-m-d', strtotime('+20 days')),
            date('Y-m-d', strtotime('+300 days'))
        );

        self::assertSame(ResidentStatus::PENDING, $this->status->forUser($this->studentId)['status']);
        self::assertSame([], $this->status->buildingsFor([$this->studentId]));

        $this->db->prepare("UPDATE residence_applications SET status = 'rejected' WHERE id = ?")
            ->execute([$applicationId]);
        self::assertSame(ResidentStatus::OUTSIDE, $this->status->forUser($this->studentId)['status']);
    }

    public function test_future_or_ended_bed_does_not_count_as_living_in_the_dormitory(): void
    {
        $contractId = $this->createResidenceContract(
            $this->studentId,
            date('Y-m-d', strtotime('+400 days')),
            date('Y-m-d', strtotime('+700 days'))
        );
        $allocation = $this->operations->allocateBed($contractId, $this->bedId, $this->managerId, null);

        // Bed starts next year: the student is still waiting, not a resident.
        self::assertSame(ResidentStatus::PENDING, $this->status->forUser($this->studentId)['status']);
        self::assertSame([], $this->status->buildingsFor([$this->studentId]));

        // Stay already over (bed and application both ended yesterday): outside again.
        $yesterday = date('Y-m-d', strtotime('-1 day'));
        $this->db->prepare('UPDATE residence_bed_allocations SET start_date = ?, end_date = ? WHERE id = ?')
            ->execute([date('Y-m-d', strtotime('-200 days')), $yesterday, (int)$allocation['id']]);
        $this->db->prepare('UPDATE residence_applications SET start_date = ?, end_date = ? WHERE user_id = ?')
            ->execute([date('Y-m-d', strtotime('-200 days')), $yesterday, $this->studentId]);
        self::assertSame(ResidentStatus::OUTSIDE, $this->status->forUser($this->studentId)['status']);
        self::assertSame([], $this->status->buildingsFor([$this->studentId]));
    }

    private function createApplication(int $userId, string $start, string $end): int
    {
        $this->db->prepare(
            'INSERT INTO residence_applications
                (application_number, user_id, start_date, end_date, preferred_room_type)
             VALUES (?, ?, ?, ?, ?)'
        )->execute(['RS-' . strtoupper(bin2hex(random_bytes(5))), $userId, $start, $end, 'standard']);
        return (int)$this->db->lastInsertId();
    }

    private function createResidenceContract(int $userId, string $start, string $end): int
    {
        $applicationId = $this->createApplication($userId, $start, $end);
        $this->db->prepare(
            'INSERT INTO residence_contracts
                (contract_number, application_id, user_id, start_date, end_date, status)
             VALUES (?, ?, ?, ?, ?, "pending_assignment")'
        )->execute(['HD-RS-' . strtoupper(bin2hex(random_bytes(5))), $applicationId, $userId, $start, $end]);
        return (int)$this->db->lastInsertId();
    }

    private function createUser(string $role): int
    {
        $this->db->prepare(
            'INSERT INTO users (name, email, password, role, is_verified) VALUES (?, ?, ?, ?, 1)'
        )->execute([
            'Resident Status Test',
            'resident-status-' . bin2hex(random_bytes(6)) . '@example.test',
            password_hash('TestPass123', PASSWORD_DEFAULT),
            $role,
        ]);
        return (int)$this->db->lastInsertId();
    }
}
