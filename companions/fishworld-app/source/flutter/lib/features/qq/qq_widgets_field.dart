part of 'fish_qq.dart';

// 从 fish_qq.dart 析出（第 6 段 #20②）：表单控件（基础）


class _LabeledField extends StatelessWidget {
  final String label;
  final TextEditingController controller;
  final String hint;
  final bool obscure;
  const _LabeledField(
      {required this.label,
      required this.controller,
      required this.hint,
      this.obscure = false});
  @override
  Widget build(BuildContext context) => Row(children: [
        SizedBox(
            width: 120,
            child: Text(label, style: TextStyle(fontSize: WhaleTokens.fsBody, color: _muted))),
        Expanded(
            child: SizedBox(
          height: 40,
          child: TextField(
            controller: controller,
            obscureText: obscure,
            style: TextStyle(fontSize: WhaleTokens.fsLabel, color: _text),
            decoration: InputDecoration(
              isDense: true,
              hintText: hint,
              hintStyle:
                  TextStyle(fontSize: WhaleTokens.fsBody, color: _text.withValues(alpha: 0.35)),
              filled: true,
              fillColor: _card,
              border: OutlineInputBorder(
                  borderRadius: BorderRadius.circular(WhaleTokens.rSm),
                  borderSide: BorderSide(color: _line)),
              enabledBorder: OutlineInputBorder(
                  borderRadius: BorderRadius.circular(WhaleTokens.rSm),
                  borderSide: BorderSide(color: _line)),
              focusedBorder: OutlineInputBorder(
                  borderRadius: BorderRadius.circular(WhaleTokens.rSm),
                  borderSide: BorderSide(color: _text.withValues(alpha: 0.28))),
              contentPadding:
                  const EdgeInsets.symmetric(horizontal: 10, vertical: 10),
            ),
          ),
        )),
      ]);
}


class _SmallField extends StatelessWidget {
  final TextEditingController controller;
  final String hint;
  final FocusNode? focusNode;
  const _SmallField(
      {required this.controller, required this.hint, this.focusNode});
  @override
  Widget build(BuildContext context) => SizedBox(
        height: 40,
        child: TextField(
          controller: controller,
          focusNode: focusNode,
          textAlignVertical: TextAlignVertical.center,
          style: TextStyle(fontSize: WhaleTokens.fsBody, color: _text),
          decoration: InputDecoration(
            isDense: true,
            hintText: hint,
            hintStyle:
                TextStyle(fontSize: WhaleTokens.fsBody, color: _text.withValues(alpha: 0.35)),
            filled: true,
            fillColor: _card,
            border: OutlineInputBorder(
                borderRadius: BorderRadius.circular(WhaleTokens.rSm),
                borderSide: BorderSide(color: _text.withValues(alpha: 0.10))),
            enabledBorder: OutlineInputBorder(
                borderRadius: BorderRadius.circular(WhaleTokens.rSm),
                borderSide: BorderSide(color: _text.withValues(alpha: 0.10))),
            focusedBorder: OutlineInputBorder(
                borderRadius: BorderRadius.circular(WhaleTokens.rSm),
                borderSide: BorderSide(color: _text.withValues(alpha: 0.30))),
            contentPadding:
                const EdgeInsets.symmetric(horizontal: 12, vertical: 0),
          ),
        ),
      );
}


class _SwitchRow extends StatelessWidget {
  final String title;
  final String hint;
  final bool value;
  final bool danger;
  final ValueChanged<bool>? onChanged;
  const _SwitchRow(
      {required this.title,
      required this.hint,
      required this.value,
      this.danger = false,
      this.onChanged});
  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.symmetric(vertical: 8),
        child: Row(children: [
          Expanded(
              child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                Row(children: [
                  Flexible(
                      child: Text(title,
                          style: TextStyle(fontSize: WhaleTokens.fsSub, color: _text))),
                  if (danger)
                    Padding(
                      padding: const EdgeInsets.only(left: 6),
                      child: Container(
                        padding: const EdgeInsets.symmetric(
                            horizontal: 5, vertical: 1),
                        decoration: BoxDecoration(
                            border:
                                Border.all(color: _muted.withValues(alpha: .6)),
                            borderRadius: BorderRadius.circular(WhaleTokens.rSm)),
                        child: Text('外发',
                            style: TextStyle(fontSize: WhaleTokens.fsCaption, color: _muted)),
                      ),
                    ),
                ]),
                if (hint.isNotEmpty)
                  Padding(
                      padding: const EdgeInsets.only(top: 4),
                      child: Text(hint,
                          maxLines: 4,
                          style: TextStyle(
                              fontSize: WhaleTokens.fsBody,
                              height: 1.5,
                              color: _text.withValues(alpha: 0.4)))),
              ])),
          const SizedBox(width: 16),
          Semantics(
            label: title,
            toggled: value,
            child:
                FishSwitch(value: value, danger: danger, onChanged: onChanged),
          ),
        ]),
      );
}


class _GlassDropdown extends StatelessWidget {
  final String value;
  final List<List<String>> items;
  final ValueChanged<String> onChanged;
  const _GlassDropdown(
      {required this.value, required this.items, required this.onChanged});
  @override
  Widget build(BuildContext context) {
    final label =
        items.firstWhere((e) => e[0] == value, orElse: () => [value, value])[1];
    return PopupMenuButton<String>(
      tooltip: '',
      color: _card,
      elevation: 0,
      shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(WhaleTokens.rSm),
          side: BorderSide(color: _line)),
      onSelected: onChanged,
      itemBuilder: (_) => [
        for (final item in items)
          PopupMenuItem(
              value: item[0],
              child:
                  Text(item[1], style: TextStyle(fontSize: WhaleTokens.fsBody, color: _text))),
      ],
      child: Container(
        height: 32,
        padding: const EdgeInsets.symmetric(horizontal: 12),
        decoration: BoxDecoration(
            color: _card,
            borderRadius: BorderRadius.circular(WhaleTokens.rSm),
            border: Border.all(color: _text.withValues(alpha: 0.10))),
        child: Row(mainAxisSize: MainAxisSize.min, children: [
          Text(label, style: TextStyle(fontSize: WhaleTokens.fsBody, color: _text)),
          const SizedBox(width: 8),
          Icon(Icons.keyboard_arrow_down, size: WhaleTokens.iconMd, color: _muted),
        ]),
      ),
    );
  }
}
