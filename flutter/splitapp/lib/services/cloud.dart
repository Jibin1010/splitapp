import 'dart:convert';
import 'package:flutter/foundation.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:google_sign_in/google_sign_in.dart';
import 'package:http/http.dart' as http;
import '../models/split_types.dart';

typedef Json = Map<String, dynamic>;

typedef PeoplePage = ({List<Person> people, int? nextOffset});

class CloudError implements Exception {
  final String message;
  final String? code;
  CloudError(this.message, [this.code]);
  @override
  String toString() => message;
}

class Cloud {
  static final instance = Cloud();
  final http.Client client;
  Cloud({http.Client? client}) : client = client ?? http.Client();
  static const _storage = FlutterSecureStorage();
  // The OCR worker only accepts receipt uploads. Session keys stay scoped
  // to the backend that issued them.
  static const _host = String.fromEnvironment(
    'BACKEND_URL',
    defaultValue: 'https://splitapp-ruddy.vercel.app',
  );
  static const _worker = String.fromEnvironment(
    'WA_WORKER_URL',
    defaultValue: 'https://wa-automate-api.wa-automate-worker.workers.dev',
  );
  static const _key = 'splitledger.session.$_host';
  String? _token;
  Json? user;
  bool get signedIn => user != null;

  Future<Json> request(
    String path, {
    Json? body,
    String? method,
    bool worker = false,
    bool anonymous = false,
  }) async {
    final base = worker ? _worker : _host;
    final uri = Uri.parse('${base.replaceFirst(RegExp(r'/+$'), '')}/api/$path');
    final request = http.Request(method ?? (body == null ? 'GET' : 'POST'), uri)
      ..followRedirects = false;
    request.headers['Content-Type'] = 'application/json';
    if (!anonymous && _token != null && (signedIn || path == 'cloud-auth/me')) {
      request.headers['Authorization'] = 'Bearer $_token';
      if (path == 'cloud-auth/session') {
        request.headers['Cookie'] = 'cloud_session=$_token';
      }
    }
    if (body != null) request.body = jsonEncode(body);
    final response = await client
        .send(request)
        .then(http.Response.fromStream)
        .timeout(const Duration(seconds: 35));
    final rawBody = utf8.decode(response.bodyBytes).trim();
    Json data = const {};
    if (rawBody.isNotEmpty) {
      try {
        final decoded = jsonDecode(rawBody);
        if (decoded is Json) {
          data = decoded;
        }
      } on FormatException {
        if (response.statusCode >= 200 && response.statusCode < 300) {
          throw CloudError('Unexpected response from server (${response.statusCode}).');
        }
      }
    }
    if (response.statusCode < 200 ||
        response.statusCode >= 300 ||
        data['success'] == false ||
        data['ok'] == false) {
      final error = data['error'];
      final fallbackMessage = response.statusCode == 405
          ? 'This action is not yet enabled on the server (HTTP 405).'
          : 'Request failed (${response.statusCode}).';
      throw CloudError(
        (error is Map ? error['message'] : error)?.toString() ??
            fallbackMessage,
        data['code'] as String?,
      );
    }
    if (path.startsWith('phone-verification/') &&
        data['status'] == 'verified') {
      final cookie = response.headers['set-cookie'] ?? '';
      data['sessionToken'] ??= RegExp(
        r'cloud_session=([^;, ]+)',
      ).firstMatch(cookie)?.group(1);
    }
    return data;
  }

  Future<PeoplePage> searchUsers(String input, {int offset = 0}) async {
    final term = input.trim();
    if (term.isEmpty || !signedIn) {
      return (people: <Person>[], nextOffset: null);
    }
    final params = {
      'q': term,
      'limit': '20',
      if (!RegExp(r'^[+0-9 ()-]+$').hasMatch(term)) 'mode': 'names',
      if (offset > 0) 'offset': '$offset',
    };
    final data = await request(
      'users/search?${Uri(queryParameters: params).query}',
    ).timeout(const Duration(seconds: 8));
    // The API pads short result lists with demo contacts.
    final people = (data['results'] as List)
        .whereType<Json>()
        .where((row) => row['source'] == 'database')
        .map(Person.fromJson)
        .where((p) => p.id.isNotEmpty && p.name.trim().isNotEmpty)
        .toList();
    final next = data['nextOffset'];
    return (
      people: people,
      nextOffset: next is int && next > offset ? next : null,
    );
  }

  Future<void> restore() async {
    _token = await _storage.read(key: _key);
    if (_token != null) {
      final data = await request(
        'cloud-auth/me',
      ).timeout(const Duration(seconds: 5));
      user = data['user'] as Json;
    }
  }

  Future<void> refresh() async {
    final data = await request('cloud-auth/me');
    user = data['user'] as Json;
  }

  Future<void> accept(Json response) async {
    final token = response['sessionToken'] as String?;
    if (token == null || token.isEmpty) {
      throw CloudError('No session returned. Sign in again.');
    }
    final previous = _token;
    _token = token;
    try {
      final data = await request('cloud-auth/me');
      if (data['user']?['id'] == null) throw CloudError('Account unavailable.');
      await _storage.write(key: _key, value: token);
      user = data['user'] as Json;
    } catch (_) {
      _token = previous;
      rethrow;
    }
  }

  Future<void> logout() async {
    try {
      await request(
        'cloud-auth/session',
        method: 'POST',
      ).timeout(const Duration(seconds: 5));
    } finally {
      await _storage.delete(key: _key);
      _token = null;
      user = null;
    }
  }

  Future<void>? _googleSetup;
  Future<String> googleToken({bool drive = false}) async {
    const server = String.fromEnvironment(
      'GOOGLE_SERVER_CLIENT_ID',
      defaultValue:
          '683073470249-2jfttvl111jep9huk95ma5a5860vs8kb.apps.googleusercontent.com',
    );
    const ios = String.fromEnvironment(
      'GOOGLE_IOS_CLIENT_ID',
      defaultValue:
          '683073470249-77ium3th5ds0adf5959262mofrt4q98c.apps.googleusercontent.com',
    );
    if (defaultTargetPlatform == TargetPlatform.iOS && ios.isEmpty) {
      throw CloudError(
        'Configure the iOS Google client and callback scheme first.',
      );
    }
    if (server.isEmpty) {
      throw CloudError(
        'Google sign-in needs a configured GOOGLE_SERVER_CLIENT_ID.',
      );
    }
    final google = GoogleSignIn.instance;
    await (_googleSetup ??= google.initialize(
      serverClientId: server,
      clientId: ios.isEmpty ? null : ios,
    ));
    final scopes = [
      'email',
      'profile',
      if (drive) 'https://www.googleapis.com/auth/drive.file',
    ];
    final account = await google.authenticate(scopeHint: scopes);
    final auth = await account.authorizationClient.authorizeScopes(scopes);
    return auth.accessToken;
  }

  Future<void> googleLogin(Future<bool> Function() approveMerge) async {
    final access = await googleToken();
    final payload = <String, dynamic>{
      'accessToken': access,
      'linkMode': signedIn,
    };
    try {
      await accept(await request('cloud-auth/google', body: payload));
    } on CloudError catch (problem) {
      if (problem.code != 'DUPLICATE_GOOGLE_ACCOUNT') rethrow;
      if (await approveMerge()) {
        await accept(
          await request(
            'cloud-auth/google',
            body: {...payload, 'confirmMerge': true},
          ),
        );
      }
    }
  }
}
