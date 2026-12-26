import 'dart:async';

import 'package:material_ui/material_ui.dart';

import '../api/models.dart';
import '../api/services.dart';
import '../state/session.dart';
import '../ui/format.dart';
import '../ui/theme.dart';
import '../ui/residence_badge.dart';
import '../ui/widgets.dart';

/// Danh sách hội thoại (same conversations as the web chat).
class ChatListScreen extends StatefulWidget {
  const ChatListScreen({super.key});

  @override
  State<ChatListScreen> createState() => _ChatListScreenState();
}

class _ChatListScreenState extends State<ChatListScreen> {
  List<Conversation>? _items;
  Object? _error;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    try {
      final items = await Api.conversations();
      if (!mounted) return;
      setState(() {
        _items = items;
        _error = null;
      });
    } catch (e) {
      if (mounted) setState(() => _error = e);
    }
  }

  @override
  Widget build(BuildContext context) {
    final items = _items;
    return Scaffold(
      appBar: AppBar(title: const Text('Tin nhắn')),
      body: !Session.instance.signedIn
          ? const LoginRequired(text: 'Đăng nhập để nhắn tin với người bán.')
          : items == null
              ? (_error != null ? ErrorState(_error!, onRetry: _load) : const Center(child: CircularProgressIndicator()))
              : items.isEmpty
                  ? const EmptyState(icon: Icons.chat_bubble_outline, text: 'Chưa có cuộc trò chuyện nào.\nBấm "Chat ngay" ở một sản phẩm để hỏi người bán.')
                  : RefreshIndicator(
                      onRefresh: _load,
                      child: ListView.separated(
                        itemCount: items.length,
                        separatorBuilder: (_, _) => const Divider(height: 1, indent: 72),
                        itemBuilder: (context, i) {
                          final c = items[i];
                          return Material(
                            color: Colors.white,
                            child: ListTile(
                              leading: CircleAvatar(
                                backgroundColor: Brand.primary.withValues(alpha: .1),
                                child: Text(c.otherUserName.isEmpty ? '?' : c.otherUserName.characters.first.toUpperCase(),
                                    style: const TextStyle(color: Brand.primary, fontWeight: FontWeight.w700)),
                              ),
                              title: Row(children: [
                                Flexible(
                                  child: Text(c.otherUserName,
                                      overflow: TextOverflow.ellipsis,
                                      style: TextStyle(fontWeight: c.unreadCount > 0 ? FontWeight.w800 : FontWeight.w500)),
                                ),
                                const SizedBox(width: 6),
                                ResidentBadge(resident: c.otherUserResident, building: c.otherUserBuilding, dense: true),
                              ]),
                              subtitle: Text(
                                '${c.productTitle} · ${c.lastMessage.isEmpty ? 'Chưa có tin nhắn' : c.lastMessage}',
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                              ),
                              trailing: Column(mainAxisAlignment: MainAxisAlignment.center, crossAxisAlignment: CrossAxisAlignment.end, children: [
                                Text(timeAgo(c.updatedAt), style: const TextStyle(fontSize: 11, color: Colors.black45)),
                                if (c.unreadCount > 0)
                                  Container(
                                    margin: const EdgeInsets.only(top: 4),
                                    padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 1),
                                    decoration: BoxDecoration(color: Brand.price, borderRadius: BorderRadius.circular(10)),
                                    child: Text('${c.unreadCount}', style: const TextStyle(color: Colors.white, fontSize: 11)),
                                  ),
                              ]),
                              onTap: () async {
                                await Navigator.of(context).push(MaterialPageRoute(builder: (_) => ChatScreen(conversation: c)));
                                _load();
                              },
                            ),
                          );
                        },
                      ),
                    ),
    );
  }
}

class ChatScreen extends StatefulWidget {
  const ChatScreen({super.key, required this.conversation});

  final Conversation conversation;

  @override
  State<ChatScreen> createState() => _ChatScreenState();
}

class _ChatScreenState extends State<ChatScreen> {
  static const _pollEvery = Duration(seconds: 4);

  final List<ChatMessage> _messages = [];
  final _input = TextEditingController();
  final _scroll = ScrollController();
  Timer? _timer;
  bool _polling = false;
  bool _sending = false;
  Object? _error;

  int get _lastId => _messages.isEmpty ? 0 : _messages.last.id;

  @override
  void initState() {
    super.initState();
    _poll();
    _timer = Timer.periodic(_pollEvery, (_) => _poll());
  }

  @override
  void dispose() {
    _timer?.cancel();
    _input.dispose();
    _scroll.dispose();
    super.dispose();
  }

  Future<void> _poll() async {
    if (_polling) return;
    _polling = true;
    try {
      final fresh = await Api.messages(widget.conversation.id, afterId: _lastId);
      if (!mounted) return;
      final known = _messages.map((m) => m.id).toSet();
      final added = fresh.where((m) => !known.contains(m.id)).toList();
      setState(() {
        _messages.addAll(added);
        _error = null;
      });
      if (added.isNotEmpty) _scrollToEnd();
    } catch (e) {
      if (mounted && _messages.isEmpty) setState(() => _error = e);
    } finally {
      _polling = false;
    }
  }

  void _scrollToEnd() {
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (_scroll.hasClients) {
        _scroll.animateTo(_scroll.position.maxScrollExtent, duration: const Duration(milliseconds: 200), curve: Curves.easeOut);
      }
    });
  }

  Future<void> _send() async {
    final text = _input.text.trim();
    if (text.isEmpty || _sending) return;
    if (text.length > 1000) {
      showSnack(context, 'Tin nhắn tối đa 1000 ký tự.');
      return;
    }
    setState(() => _sending = true);
    try {
      await Api.sendMessage(widget.conversation.id, text);
      _input.clear();
      await _poll();
    } catch (e) {
      if (mounted) showSnack(context, errorText(e));
    } finally {
      if (mounted) setState(() => _sending = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final c = widget.conversation;
    return Scaffold(
      appBar: AppBar(
        title: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Row(children: [
            Flexible(child: Text(c.otherUserName, overflow: TextOverflow.ellipsis, style: const TextStyle(fontSize: 16))),
            const SizedBox(width: 6),
            ResidentBadge(resident: c.otherUserResident, building: c.otherUserBuilding, dense: true),
          ]),
          Text(c.productTitle, maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontSize: 12, color: Colors.white70)),
        ]),
        actions: [
          IconButton(
            tooltip: 'Xem sản phẩm',
            icon: const Icon(Icons.inventory_2_outlined),
            onPressed: () => Navigator.of(context).pushNamed('/product/${c.productId}'),
          ),
        ],
      ),
      body: Column(children: [
        Expanded(
          child: _error != null
              ? ErrorState(_error!, onRetry: _poll)
              : _messages.isEmpty
                  ? const EmptyState(icon: Icons.waving_hand_outlined, text: 'Gửi lời chào và hỏi tình trạng món đồ nhé.')
                  : ListView.builder(
                      controller: _scroll,
                      padding: const EdgeInsets.all(12),
                      itemCount: _messages.length,
                      itemBuilder: (context, i) => _Bubble(_messages[i]),
                    ),
        ),
        SafeArea(
          top: false,
          child: Container(
            color: Colors.white,
            padding: const EdgeInsets.fromLTRB(8, 6, 8, 6),
            child: Row(children: [
              Expanded(
                child: TextField(
                  key: const ValueKey('chat-input'),
                  controller: _input,
                  minLines: 1,
                  maxLines: 4,
                  textInputAction: TextInputAction.send,
                  onSubmitted: (_) => _send(),
                  decoration: const InputDecoration(hintText: 'Nhập tin nhắn…', isDense: true),
                ),
              ),
              const SizedBox(width: 6),
              IconButton.filled(
                key: const ValueKey('chat-send'),
                onPressed: _sending ? null : _send,
                icon: const Icon(Icons.send),
              ),
            ]),
          ),
        ),
      ]),
    );
  }
}

class _Bubble extends StatelessWidget {
  const _Bubble(this.message);

  final ChatMessage message;

  @override
  Widget build(BuildContext context) {
    final me = message.isMe;
    final offer = message.type == 'offer' && message.offerPrice != null;
    final status = switch (message.offerStatus) {
      'accepted' => 'Đã chấp nhận',
      'rejected' => 'Đã từ chối',
      'pending' => 'Chờ phản hồi',
      _ => null,
    };
    return Align(
      alignment: me ? Alignment.centerRight : Alignment.centerLeft,
      child: Container(
        constraints: BoxConstraints(maxWidth: MediaQuery.of(context).size.width * .75),
        margin: const EdgeInsets.symmetric(vertical: 3),
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
        decoration: BoxDecoration(
          color: me ? Brand.primary : Colors.white,
          borderRadius: BorderRadius.circular(14),
          border: offer ? Border.all(color: Brand.buy, width: 1.5) : null,
        ),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          if (!me && message.type == 'bot')
            const Text('Trợ lý AI', style: TextStyle(fontSize: 11, fontWeight: FontWeight.w700, color: Brand.building)),
          if (offer)
            Text('Đề nghị giá ${vnd(message.offerPrice)}${status == null ? '' : ' · $status'}',
                style: TextStyle(fontWeight: FontWeight.w700, color: me ? Colors.white : Brand.buy)),
          // Plain Text: the body is never interpreted as markup.
          if (message.body.isNotEmpty) Text(message.body, style: TextStyle(color: me ? Colors.white : Colors.black87)),
          const SizedBox(height: 2),
          Text(message.time, style: TextStyle(fontSize: 10, color: me ? Colors.white70 : Colors.black38)),
        ]),
      ),
    );
  }
}
