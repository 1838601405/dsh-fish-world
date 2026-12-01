part of 'fish_qq.dart';

// 从 fish_qq.dart 析出（第 6 段 #20②）：数值与下拉


class _DailyLimitRow extends StatelessWidget {
  final int value;
  final ValueChanged<num> onSave;
  const _DailyLimitRow({required this.value, required this.onSave});
  @override
  Widget build(BuildContext context) {
    final on = value > 0;
    final last = int.tryParse(UiStore.get('fw.qq.dailyLast') ?? '') ?? 200;
    return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      _SwitchRow(
        title: '限制每天最多发几条',
        hint: on ? '' : '关掉 = 不限制，想发多少发多少',
        value: on,
        onChanged: (v) {
          if (v) {
            onSave(last <= 0 ? 200 : last);
          } else {
            onSave(0);
          }
        },
      ),
      if (on)
        _NumField(
          title: '每天最多',
          hint: '',
          value: value.toDouble(),
          min: 0,
          max: 3000,
          unit: '条',
          onSave: (v) {
            final n = v.toInt();
            if (n > 0) UiStore.set('fw.qq.dailyLast', n.toString());
            onSave(n);
          },
        )
      else
        Padding(
          padding: const EdgeInsets.only(left: 2, bottom: 8),
          child: Text('当前：不限制', style: TextStyle(fontSize: WhaleTokens.fsSmall, color: _muted)),
        ),
    ]);
  }
}


class _NumField extends StatefulWidget {
  final String title;
  final String hint;
  final double value;
  final double min;
  final double max;
  final String unit;
  final ValueChanged<num> onSave;
  const _NumField(
      {required this.title,
      required this.hint,
      required this.value,
      required this.min,
      required this.max,
      required this.unit,
      required this.onSave});
  @override
  State<_NumField> createState() => _NumFieldState();
}


class _NumFieldState extends State<_NumField> {
  late final TextEditingController _ctl =
      TextEditingController(text: _fmt(widget.value));
  final _focus = FocusNode();

  static String _fmt(double v) =>
      v == v.roundToDouble() ? v.toInt().toString() : v.toString();

  @override
  void initState() {
    super.initState();
    _focus.addListener(() {
      if (!_focus.hasFocus) _commit();
    });
  }

  @override
  void didUpdateWidget(covariant _NumField old) {
    super.didUpdateWidget(old);
    if (!_focus.hasFocus && _fmt(widget.value) != _ctl.text)
      _ctl.text = _fmt(widget.value);
  }

  @override
  void dispose() {
    _focus.dispose();
    _ctl.dispose();
    super.dispose();
  }

  void _commit() {
    final raw = _ctl.text.trim();
    final parsed = num.tryParse(raw);
    if (parsed == null) {
      _ctl.text = _fmt(widget.value);
      return;
    }
    var v = parsed.toDouble();
    if (v < widget.min) v = widget.min;
    if (v > widget.max) v = widget.max;
    final fixed = v == v.roundToDouble() ? v.toInt() : v;
    _ctl.text = _fmt(v);
    if (fixed != widget.value) widget.onSave(fixed);
  }

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.only(bottom: 14),
      child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
        SizedBox(
            width: 150,
            child:
                Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(widget.title, style: TextStyle(fontSize: WhaleTokens.fsBody, color: _text)),
              if (widget.hint.isNotEmpty)
                Padding(
                    padding: const EdgeInsets.only(top: 2),
                    child: Text(widget.hint,
                        style: TextStyle(
                            fontSize: WhaleTokens.fsCaption, height: 1.4, color: _muted))),
            ])),
        const SizedBox(width: 12),
        SizedBox(
          width: 120,
          child: Semantics(
            label: widget.title,
            child: TextField(
              controller: _ctl,
              focusNode: _focus,
              keyboardType:
                  const TextInputType.numberWithOptions(decimal: false),
              textInputAction: TextInputAction.done,
              onSubmitted: (_) => _commit(),
              style: TextStyle(
                  fontSize: WhaleTokens.fsLabel,
                  color: _text,
                  fontFeatures: const [FontFeature.tabularFigures()]),
              decoration: InputDecoration(
                isDense: true,
                contentPadding:
                    const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
                suffixText: widget.unit.isEmpty ? null : widget.unit,
                suffixStyle: TextStyle(fontSize: WhaleTokens.fsSmall, color: _muted),
                filled: true,
                fillColor: _card,
                border: OutlineInputBorder(
                    borderRadius: BorderRadius.circular(WhaleTokens.rSm),
                    borderSide:
                        BorderSide(color: _text.withValues(alpha: 0.10))),
                enabledBorder: OutlineInputBorder(
                    borderRadius: BorderRadius.circular(WhaleTokens.rSm),
                    borderSide:
                        BorderSide(color: _text.withValues(alpha: 0.10))),
              ),
            ),
          ),
        ),
        const SizedBox(width: 10),
        Text(
            widget.min.toInt().toString() + '–' + widget.max.toInt().toString(),
            style: TextStyle(fontSize: WhaleTokens.fsCaption, color: _muted)),
      ]),
    );
  }
}


class _SelectField extends StatelessWidget {
  final String title;
  final String hint;
  final int value;
  final Map<int, String> options;
  final ValueChanged<int> onChanged;
  const _SelectField(
      {required this.title,
      required this.hint,
      required this.value,
      required this.options,
      required this.onChanged});
  @override
  Widget build(BuildContext context) {
    final items = [
      for (final e in options.entries) [e.key.toString(), e.value]
    ];
    return Padding(
      padding: const EdgeInsets.only(bottom: 14),
      child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
        SizedBox(
            width: 150,
            child:
                Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(title, style: TextStyle(fontSize: WhaleTokens.fsBody, color: _text)),
              if (hint.isNotEmpty)
                Padding(
                    padding: const EdgeInsets.only(top: 2),
                    child: Text(hint,
                        style: TextStyle(
                            fontSize: WhaleTokens.fsCaption, height: 1.4, color: _muted))),
            ])),
        const SizedBox(width: 12),
        _GlassDropdown(
          value: value.toString(),
          items: items,
          onChanged: (v) => onChanged(int.tryParse(v) ?? 0),
        ),
      ]),
    );
  }
}
