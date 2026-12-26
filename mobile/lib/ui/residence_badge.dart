import 'package:material_ui/material_ui.dart';

import '../api/models.dart';

/// "Cư dân KTX" / "Ngoài KTX" at a glance, same rules and colours as the website.
/// The status comes from the bed the dormitory office assigned, never from a typed address.

class ResidenceTone {
  const ResidenceTone(this.fg, this.bg, this.border);
  final Color fg;
  final Color bg;
  final Color border;
}

const _resident = ResidenceTone(Color(0xFF047857), Color(0xFFECFDF5), Color(0xFFA7F3D0)); // emerald
const _outside = ResidenceTone(Color(0xFF57534E), Color(0xFFF5F5F4), Color(0xFFE7E5E4)); // stone
const _pending = ResidenceTone(Color(0xFFB45309), Color(0xFFFFFBEB), Color(0xFFFDE68A)); // amber
const _staff = ResidenceTone(Color(0xFF6D28D9), Color(0xFFF5F3FF), Color(0xFFDDD6FE)); // violet

class _Pill extends StatelessWidget {
  const _Pill({required this.tone, required this.icon, required this.text, this.dense = false, this.keyName});

  final ResidenceTone tone;
  final IconData icon;
  final String text;
  final bool dense;
  final String? keyName;

  @override
  Widget build(BuildContext context) => Container(
        key: keyName == null ? null : ValueKey<String>(keyName!),
        padding: EdgeInsets.symmetric(horizontal: dense ? 6 : 8, vertical: dense ? 2 : 3),
        decoration: BoxDecoration(
          color: tone.bg.withValues(alpha: 0.95),
          border: Border.all(color: tone.border),
          borderRadius: BorderRadius.circular(999),
        ),
        child: Row(mainAxisSize: MainAxisSize.min, children: [
          Icon(icon, size: dense ? 11 : 13, color: tone.fg),
          const SizedBox(width: 3),
          Flexible(
            child: Text(
              text,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: TextStyle(color: tone.fg, fontSize: dense ? 10 : 11.5, fontWeight: FontWeight.w700),
            ),
          ),
        ]),
      );
}

/// Badge for another person (seller, chat partner). Shows nothing when the server did not say.
class ResidentBadge extends StatelessWidget {
  const ResidentBadge({super.key, required this.resident, this.building, this.dense = false});

  final bool? resident;
  final String? building;
  final bool dense;

  @override
  Widget build(BuildContext context) {
    final r = resident;
    if (r == null) return const SizedBox.shrink();
    return _Pill(
      keyName: r ? 'resident-badge-yes' : 'resident-badge-no',
      tone: r ? _resident : _outside,
      icon: r ? Icons.apartment : Icons.home_outlined,
      text: r ? 'Cư dân KTX${building == null ? '' : ' · $building'}' : 'Ngoài KTX',
      dense: dense,
    );
  }
}

class ResidenceLook {
  const ResidenceLook(this.label, this.short, this.detail, this.tone, this.icon);
  final String label;
  final String short;
  final String detail;
  final ResidenceTone tone;
  final IconData icon;
  Color get color => tone.fg;
}

String _viDate(String ymd) {
  final parts = ymd.split('-');
  if (parts.length != 3) return ymd;
  return '${int.tryParse(parts[2]) ?? parts[2]}/${int.tryParse(parts[1]) ?? parts[1]}/${parts[0]}';
}

/// How the signed-in user's own status is shown (null for non-students), mirroring the website.
ResidenceLook? residenceLook(AppUser? user) {
  if (user == null || user.role != 'student') return null;
  final r = user.residence;
  final roles = user.roles;
  if (r?.status == 'resident') {
    final b = r!.buildingName;
    return ResidenceLook(
      'Cư dân KTX${b == null ? '' : ' · $b'}',
      'KTX${b == null ? '' : ' · $b'}',
      [if (r.roomNumber != null) 'Phòng ${r.roomNumber}', if (r.until != null) 'ở đến ${_viDate(r.until!)}'].join(' · '),
      _resident,
      Icons.apartment,
    );
  }
  if (roles.contains('dorm_manager') || roles.contains('service_staff')) {
    return ResidenceLook(
      roles.contains('dorm_manager') ? 'Ban quản lý KTX' : 'Nhân viên dịch vụ KTX',
      'Cán bộ KTX',
      'Tài khoản cán bộ, không phải cư dân',
      _staff,
      Icons.admin_panel_settings_outlined,
    );
  }
  if (r?.status == 'pending') {
    return const ResidenceLook('Chờ xếp phòng KTX', 'Chờ xếp phòng', 'Đơn đăng ký đang được xét hoặc chờ nhận giường',
        _pending, Icons.schedule);
  }
  return const ResidenceLook('Ngoài KTX', 'Ngoài KTX', 'Bạn chưa có chỗ ở KTX đang hiệu lực', _outside, Icons.home_outlined);
}

/// The signed-in student's own status chip (home strip, "Tôi" header).
class MyResidenceChip extends StatelessWidget {
  const MyResidenceChip(this.user, {super.key, this.compact = false});

  final AppUser? user;
  final bool compact;

  @override
  Widget build(BuildContext context) {
    final look = residenceLook(user);
    if (look == null) return const SizedBox.shrink();
    return _Pill(
      keyName: 'my-residence-chip-${user!.residence?.status ?? 'outside'}',
      tone: look.tone,
      icon: look.icon,
      text: compact ? look.short : look.label,
    );
  }
}
