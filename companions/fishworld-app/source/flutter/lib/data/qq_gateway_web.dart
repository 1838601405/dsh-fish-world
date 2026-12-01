import 'bridge_web.dart' as bridge;
import 'qq_gateway_base.dart';

QqGateway createQqGateway() => _BridgeQqGateway();

class _BridgeQqGateway implements QqGateway {
  @override
  bool get isDesktop => false;

  /// ★ 2026-12-01 L22：Web 端从桥状态接口取（同源）。取不到就空 ⇒ 面板显示「未就绪」。
  @override
  Future<String> asrModelDir() async {
    try {
      final r = await bridge.bridgeQqState();
      final cfg = (r?['config'] as Map?) ?? const {};
      return (cfg['语音模型目录'] ?? '').toString();
    } catch (_) {
      return '';
    }
  }

  @override
  Future<Map<String, dynamic>?> loginState() async => await bridge.bridgeQqState() ?? await bridge.bridgeQqStatus();
  @override
  Future<Map<String, dynamic>?> probeLogin() => bridge.bridgeQqProbeLogin();
  @override
  Future<Map<String, dynamic>?> startProtocol() => bridge.bridgeProtocolStart();
  @override
  Future<Map<String, dynamic>?> stopProtocol() => bridge.bridgeProtocolStop();
  @override
  Future<Map<String, dynamic>?> setReceiving(bool running) => bridge.bridgeQqRecv(running ? 'start' : 'stop');
  @override
  Future<Map<String, dynamic>?> listTargets() => bridge.bridgeQqTargets();
  @override
  Future<Map<String, dynamic>?> send(String chatKey, String text) async => null;
  @override
  Future<Map<String, dynamic>?> loadConfig() => bridge.bridgeConfigGet();
  @override
  Future<Map<String, dynamic>?> saveConfig({String? baseUrl, String? token}) => bridge.bridgeQqConfig(baseUrl: baseUrl, token: token);
  @override
  Future<Map<String, dynamic>?> saveField(String key, Object? value) => bridge.bridgeQqField(key, value);
  @override
  Future<Map<String, dynamic>?> undelivered() => bridge.bridgeQqUndelivered();
  @override
  Future<Map<String, dynamic>?> redeliver({String? id, bool all = false}) =>
      bridge.bridgeQqRedeliver(id: id, all: all);
}
