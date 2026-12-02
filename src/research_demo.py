"""Loopback UI: offline fixtures, saved results, or explicit single-paper or persistent-index synthesis."""
import argparse
import json
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Lock
from urllib.parse import urlsplit, parse_qs
import sqlite3
import mimetypes

from src.research_contracts import validate_request, validate_result
from src.paper_conversation import validate_history
from src.indexed_research import IndexedContextError
from src.plain_language import fixture_view, plain_language_view, generate_view
from src.brief_store import BriefStore, BriefConflict

ROOT = Path(__file__).resolve().parents[1]
FIXTURES = ROOT / 'tests' / 'fixtures' / 'research'
ASSETS = ROOT / 'ui'
VENDOR_ASSETS = {
    '/' + path.relative_to(ASSETS).as_posix():
        (path.relative_to(ASSETS).as_posix(), mimetypes.guess_type(path)[0] or 'application/octet-stream')
    for path in (ASSETS / 'vendor' / 'katex').rglob('*')
    if path.is_file() and path.suffix in {'.js', '.css', '.woff2'}
}
SCENARIOS = {
    'full': 'normal-v1.json',
    'plain-language': 'plain-language-v1.json',
    'partial': 'normal-v1.json',
    'insufficient': 'insufficient-v1.json',
    'empty': 'empty-v1.json',
    'provider-error': None,
}


def load_demo(request: dict, scenario: str) -> dict:
    """Return a demo envelope; never relabel a canned answer as a live query."""
    submitted = validate_request(request)
    if scenario not in SCENARIOS:
        raise ValueError('Unknown demo scenario.')
    envelope = {
        'mode': 'fixture', 'scenario': scenario, 'submitted_request': submitted,
        'fixture_file': SCENARIOS[scenario], 'result': None, 'error': None,
    }
    if scenario == 'provider-error':
        envelope['error'] = {
            'code': 'provider_unavailable',
            'message': 'Simulated provider failure. No provider was called; no draft was produced.',
        }
        return envelope
    result = json.loads((FIXTURES / SCENARIOS[scenario]).read_text())
    if scenario == 'partial':
        # A UI-only variant: supported summary, abstained business translation.
        # Leave the shared canonical fixtures untouched.
        result['business_insight'].update(
            status='insufficient_evidence', implications=[], risks=[],
            limitations=['Demo partial state: evidence supports the summary, not a business recommendation.'],
        )
    validate_result(result)
    envelope['result'] = result
    envelope['plain_language'] = fixture_view(result)
    return envelope


def saved_result_envelope(result):
    """Preserve validated stage states rather than relabeling replay as success."""
    validate_result(result)
    regulatory_failed = (result.get('regulatory_checkpoint', {}).get('status') == 'failed'
                         or result.get('provenance', {}).get('stages', {}).get('regulatory') == 'failed')
    if not result['evidence']:
        scenario = 'empty'
    elif result['summary']['status'] == 'insufficient_evidence':
        scenario = 'insufficient'
    elif regulatory_failed:
        scenario = 'partial'
    elif (result.get('business_insight')
          and result['business_insight']['status'] == 'insufficient_evidence'):
        scenario = 'partial'
    else:
        scenario = 'full'
    return {'mode': 'saved-real-result', 'scenario': scenario,
            'submitted_request': result['request'], 'result': result,
            'error': ({'stage': 'regulatory', 'code': 'regulatory_failed',
                       'message': result.get('regulatory_checkpoint', {}).get('reason') or
                       'Risk and compliance assessment failed. Research and business output retained; no regulatory conclusion was produced.'}
                      if regulatory_failed else None),
            'fixture_file': None, 'plain_language': plain_language_view(result)}


def replay_presentation(result, path):
    """A damaged optional presentation must not take down valid result replay."""
    try:
        if path.stat().st_size > 120000:
            raise ValueError('Presentation file exceeds limit')
        return plain_language_view(result, json.loads(path.read_text()))
    except (OSError, ValueError, UnicodeError, RecursionError):
        return plain_language_view(result, {'status': 'failed'})


class DemoHandler(BaseHTTPRequestHandler):
    saved_result = None
    library = None
    research = None
    presentation_generate = None
    presentation_metadata = None
    research_lock = Lock()
    def log_message(self, format, *args):
        """Do not log user queries or request payloads."""

    def respond(self, status, body, content_type='application/json; charset=utf-8'):
        if not isinstance(body, bytes):
            body = json.dumps(body, allow_nan=False).encode()
        self.send_response(status)
        self.send_header('Content-Type', content_type)
        self.send_header('Content-Length', str(len(body)))
        self.send_header('Cache-Control', 'no-store')
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.send_header('Content-Security-Policy',
                         "default-src 'self'; style-src 'self'; style-src-attr 'unsafe-inline'; script-src 'self'; "
                         "connect-src 'self'; img-src 'self' data:; object-src 'none'; "
                         "base-uri 'none'; frame-ancestors 'none'; form-action 'self'")
        self.end_headers()
        self.wfile.write(body)

    def local_request(self):
        hosts = {f'127.0.0.1:{self.server.server_port}',
                 f'localhost:{self.server.server_port}'}
        return (self.headers.get('Host') in hosts
                and self.headers.get('Origin') in {None, *(f'http://{host}' for host in hosts)}
                and self.headers.get('Sec-Fetch-Site') != 'cross-site')

    def do_GET(self):
        if not self.local_request():
            self.respond(403, {'error': 'Use the local research page.'})
            return
        if self.path == '/api/config':
            config = {'live': self.research is not None,
                      'plain_language': type(self).presentation_generate is not None,
                      'library': self.library is not None}
            if getattr(self.research, 'mode', None) == 'indexed':
                try:
                    config.update(self.research.config())
                except ValueError:
                    self.respond(503, {'error': 'Research session capacity reached. Wait for idle sessions to expire or restart the host.'})
                    return
            context_id = getattr(self.research, 'paper_context_id', None)
            if context_id:
                config['paper_context_id'] = context_id
            self.respond(200, config)
            return
        if urlsplit(self.path).path.startswith('/api/briefs'):
            self.library_request()
            return
        if self.path == '/api/saved-result':
            self.respond(200, self.saved_result)
            return
        assets = {'/': ('index.html', 'text/html'),
                  '/brief-library.js': ('brief-library.js', 'text/javascript'),
                  '/app.js': ('app.js', 'text/javascript'),
                  '/research-speech.js': ('research-speech.js', 'text/javascript'),
                  '/read-aloud.mjs': ('read-aloud.mjs', 'text/javascript'),
                  '/read-aloud.css': ('read-aloud.css', 'text/css'),
                  '/answer-export.js': ('answer-export.js', 'text/javascript'),
                  '/math.js': ('math.js', 'text/javascript'),
                  '/source-reader.js': ('source-reader.js', 'text/javascript'),
                  '/styles.css': ('styles.css', 'text/css'),
                  '/reading-preferences.js': ('reading-preferences.js', 'text/javascript'),
                  '/reading-preferences.css': ('reading-preferences.css', 'text/css')}
        asset = assets.get(urlsplit(self.path).path)
        # Fixed inventory, not arbitrary file serving (including encoded traversal).
        if asset is None:
            asset = VENDOR_ASSETS.get(urlsplit(self.path).path)
        if asset is None:
            self.respond(404, {'error': 'Not found.'})
            return
        name, kind = asset
        self.respond(200, (ASSETS / name).read_bytes(), kind)

    def do_POST(self):
        if not self.local_request():
            self.respond(403, {'error': 'Use the local research page.'})
            return
        if urlsplit(self.path).path.startswith('/api/briefs'):
            self.library_request()
            return
        if self.path not in {'/api/demo', '/api/research'}:
            self.respond(404, {'error': 'Not found.'})
            return
        if self.path == '/api/research':
            if self.research is None:
                self.respond(503, {'error': 'Live synthesis is not configured.'})
                return
        if self.headers.get_content_type() != 'application/json':
            self.respond(415, {'error': 'Use application/json.'})
            return
        try:
            length = int(self.headers.get('Content-Length', '0'))
            limit = 196608 if self.path == '/api/research' else 16384
            if not 0 < length <= limit:
                raise ValueError('Request exceeds the local endpoint limit.')
            payload = json.loads(self.rfile.read(length))
            if not isinstance(payload, dict):
                raise ValueError('Request must be an object.')
            revision = payload.get('library_revision')
            if revision is not None:
                if (not self.library or not isinstance(revision, dict) or
                        set(revision) != {'brief_id', 'expected_version'} or
                        not isinstance(revision.get('brief_id'), str) or
                        not isinstance(revision.get('expected_version'), str)):
                    raise ValueError('Invalid revision target.')
                self.library.check_current(revision['brief_id'], revision['expected_version'])
            scenario = payload.get('scenario', 'full')
            if not isinstance(scenario, str):
                raise ValueError('Scenario must be a string.')
            if self.path == '/api/research':
                request = (self.research.prepare_request(payload) if getattr(self.research, 'mode', None) == 'indexed' else
                    validate_request({'query': payload.get('query'),
                    'history': validate_history(payload.get('history', []))}))
                context_id = getattr(self.research, 'paper_context_id', None)
                if request.get('history') and context_id and payload.get('paper_context_id') != context_id:
                    self.respond(409, {'code': 'paper_changed',
                        'error': 'The active paper changed; clear previous conversation context and retry.',
                        'paper_context_id': context_id})
                    return
                if len(request['query']) > 2000:
                    raise ValueError('Question exceeds 2000 characters.')
            else:
                response = load_demo({'query': payload.get('query')}, scenario)
        except BriefConflict as error:
            self.respond(409, {'error': str(error)})
            return
        except KeyError:
            self.respond(404, {'error': 'Brief not found.'})
            return
        except sqlite3.Error:
            self.respond(503, {'error': 'Saved-work storage unavailable. No generation attempted.'})
            return
        except (ValueError, TypeError):
            self.respond(400, {'error': 'Enter a question (up to 2000 characters) and valid bounded conversation history or demo scenario.'})
            return
        if self.path == '/api/research':
            if not self.research_lock.acquire(blocking=False):
                self.respond(409, {'error': 'A synthesis is already running. Please wait, then retry.'})
                return
            try:
                if getattr(self.research, 'mode', None) == 'indexed':
                    response = self.research.execute(payload)
                else:
                    response = self.research(request)
                if response.get('result'):
                    response['plain_language'] = generate_view(response['result'], generate=type(self).presentation_generate, metadata=type(self).presentation_metadata)
                if response.get('result') and getattr(self.research, 'mode', None) != 'indexed':
                    type(self).saved_result = {**response, 'mode': 'saved-real-result'}
            except IndexedContextError:
                self.respond(409, {'code': 'indexed_context_changed', 'error': 'Research context changed or conversation expired. Start a new conversation; restart/reload if the index changed. No answer accepted.'})
                return
            except Exception:
                self.respond(502, {'error': 'Synthesis failed or its citations did not validate. No answer was accepted. Retry your question.'})
                return
            finally:
                self.research_lock.release()
        if self.library and response.get('result'):
            try:
                saved = self.library.save(response, **(revision or {}))
                response['library'] = {**saved['library'], 'replayed': False}
            except (sqlite3.Error, OSError, ValueError, TypeError, KeyError):
                # Never discard an accepted answer or encourage a second model call.
                response['library_error'] = 'Answer retained but not saved. Storage may be unavailable or the revision target changed. Export the snapshot or save it again without regenerating.'
        self.respond(200, response)

    def library_request(self):
        if self.library is None:
            self.respond(503, {'error': 'Saved-work library is disabled.'})
            return
        parsed = urlsplit(self.path)
        parts = parsed.path.strip('/').split('/')
        try:
            if parts[:2] != ['api', 'briefs'] or len(parts) > 4:
                raise KeyError('Unknown library route.')
            if self.command == 'GET':
                params = parse_qs(parsed.query)
                if len(parts) == 2:
                    result = {'briefs': self.library.list(query=params.get('q', [''])[0],
                        archived=params.get('archived', ['0'])[0] == '1',
                        offset=int(params.get('offset', ['0'])[0]))}
                elif len(parts) == 3:
                    result = self.library.load(parts[2], params.get('version', [None])[0])
                else:
                    raise KeyError('Unknown library route.')
            else:
                if self.headers.get_content_type() != 'application/json':
                    self.respond(415, {'error': 'Use application/json.'})
                    return
                length = int(self.headers.get('Content-Length', '0'))
                if not 0 < length <= 8_000_000:
                    raise ValueError('Snapshot exceeds 8 MB.')
                payload = json.loads(self.rfile.read(length))
                if not isinstance(payload, dict):
                    raise ValueError('Request must be an object.')
                if len(parts) == 2:
                    envelope = payload.get('envelope')
                    if envelope is None:
                        envelope = saved_result_envelope(payload.get('result'))
                    result = self.library.save(envelope, brief_id=payload.get('brief_id'),
                        expected_version=payload.get('expected_version'), title=payload.get('title'),
                        audience=payload.get('audience', 'original'))
                elif len(parts) == 3:
                    result = self.library.update(parts[2], expected_version=payload.get('expected_version'),
                        title=payload.get('title'), archived=payload.get('archived'))
                elif parts[3] == 'reviews':
                    result = self.library.review(parts[2], version_id=payload.get('version_id'),
                        fingerprint=payload.get('fingerprint'), reviewer=payload.get('reviewer'),
                        decision=payload.get('decision'), notes=payload.get('notes'))
                elif parts[3] == 'checks':
                    result = self.library.check(parts[2], version_id=payload.get('version_id'),
                        fingerprint=payload.get('fingerprint'), key=payload.get('key'),
                        checked=payload.get('checked'))
                else:
                    raise KeyError('Unknown library route.')
            self.respond(200, result)
        except BriefConflict as error:
            self.respond(409, {'error': str(error)})
        except KeyError:
            self.respond(404, {'error': 'Brief or version not found.'})
        except (ValueError, TypeError, RecursionError):
            self.respond(400, {'error': 'Invalid saved-work request. Check the snapshot, title, version and review fields.'})
        except (sqlite3.Error, OSError):
            self.respond(503, {'error': 'Saved-work storage unavailable. Your saved data was not replaced.'})


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--port', type=int, default=8765)
    parser.add_argument('--library', type=Path, default=ROOT / 'data' / 'briefs' / 'library.sqlite3', help='Local saved-work database; initialized automatically, never synchronized through Git.')
    parser.add_argument('--no-library', action='store_true', help='Disable persistent saved work (useful for disposable fixture runs).')
    parser.add_argument('--result', type=Path, help='Replay a validated pending research result; does not execute queries.')
    parser.add_argument('--paper', type=Path, help='Enable live synthesis over one local arXiv PDF.')
    parser.add_argument('--pdf-only', action='store_true', help='Skip arXiv HTML lookup; use PDF text without math recovery.')
    parser.add_argument('--codex-model', help='Explicit model for the existing ChatGPT login; no API key.')
    parser.add_argument('--codex-effort', choices=('low', 'medium', 'high', 'xhigh'), default='medium',
                        help='Explicit subscription reasoning effort; lower effort needs source-quality evaluation.')
    parser.add_argument('--codex-bin', help='Compatible installed Codex CLI; defaults to RESEARCH_CODEX_BIN, then PATH.')
    parser.add_argument('--index', type=Path, help='Query an existing Chroma persistent index; never builds/downloads one.')
    parser.add_argument('--collection', default='arxiv_papers')
    parser.add_argument('--top-k', type=int, default=5)
    parser.add_argument('--clarification', action='store_true', help='Enable tab-scoped clarification and bounded server-owned intent history; requires --index.')
    parser.add_argument('--quality-check', action='store_true', help='Experimental claim support/relevance review for independent indexed queries; adds one model call, not human verification.')
    parser.add_argument('--configured-provider', action='store_true', help='Explicitly use the existing RESEARCH_PROVIDER configuration for indexed mode.')
    parser.add_argument('--plain-language', action='store_true', help='Generate pending plain-language presentations with the explicitly selected existing provider, including saved-result replay.')
    parser.add_argument('--presentation', type=Path, help='Replay a retained plain-language presentation bound to --result; no provider call.')
    args = parser.parse_args()
    if args.presentation and (not args.result or args.plain_language):
        parser.error('--presentation requires --result and cannot be combined with --plain-language')
    if args.plain_language and not (args.index or args.paper or args.result):
        parser.error('--plain-language requires --index, --paper or --result')
    if sum(bool(x) for x in (args.paper, args.index, args.result)) > 1:
        parser.error('--paper, --index and --result are mutually exclusive')
    if args.clarification and not args.index:
        parser.error('--clarification requires --index')
    if args.quality_check and (not args.index or args.clarification):
        parser.error('--quality-check requires --index and independent queries (no --clarification)')
    if args.index:
        if bool(args.codex_model) == bool(args.configured_provider):
            parser.error('--index requires exactly one of --codex-model or --configured-provider')
        from src.indexed_research import IndexedResearch, open_index, code_revision
        try:
            retrieve, identity, index_path = open_index(args.index, args.collection)
            if args.codex_model:
                from src.codex_generation import create_codex_generate
                generate, metadata = create_codex_generate(model=args.codex_model, binary=args.codex_bin, effort=args.codex_effort)
            else:
                from src.generation import create_generate
                generate, metadata = create_generate()
            from src.research_review import assess_regulatory
            import sys
            adapter = IndexedResearch
            if args.clarification:
                from src.indexed_clarification import ClarifyingIndexedResearch
                adapter = ClarifyingIndexedResearch
            DemoHandler.research = adapter(retrieve=retrieve, identity=identity,
                generate=generate, metadata=metadata, index_path=index_path, top_k=args.top_k,
                code_revision=code_revision(), command=sys.argv,
                quality_check=args.quality_check, regulatory_assessor=assess_regulatory)
        except Exception:
            parser.error('Indexed startup failed. Check existing index/collection, cached encoder, explicit provider and model. For Codex, select a compatible CLI with --codex-bin or RESEARCH_CODEX_BIN. No fallback, rebuild or download was attempted.')
    if args.paper:
        if not args.codex_model:
            parser.error('--paper requires --codex-model')
        from src.codex_generation import create_codex_generate
        from src.research_chat import PaperResearch, load_paper
        try:
            passages, source = load_paper(args.paper, prefer_html=not args.pdf_only)
        except (OSError, ValueError) as error:
            parser.error(str(error))
        generate, metadata = create_codex_generate(model=args.codex_model, binary=args.codex_bin, effort=args.codex_effort)
        DemoHandler.research = PaperResearch(passages, generate, metadata, source=source)
    if args.plain_language:
        if args.result:
            if not args.codex_model:
                parser.error('--result --plain-language requires --codex-model (existing subscription; no API-key fallback)')
            from src.codex_generation import create_codex_generate
            generate, metadata = create_codex_generate(model=args.codex_model, binary=args.codex_bin, effort=args.codex_effort)
        DemoHandler.presentation_generate = staticmethod(generate)
        DemoHandler.presentation_metadata = metadata
    if args.result:
        result = json.loads(args.result.read_text())
        DemoHandler.saved_result = saved_result_envelope(result)
        if args.plain_language:
            DemoHandler.saved_result['plain_language'] = generate_view(result, generate=generate, metadata=metadata)
        elif args.presentation:
            DemoHandler.saved_result['plain_language'] = replay_presentation(result, args.presentation)
    if not args.no_library:
        try:
            DemoHandler.library = BriefStore(args.library)
            if DemoHandler.saved_result:
                DemoHandler.saved_result = DemoHandler.library.save(DemoHandler.saved_result, reuse=True)
        except (sqlite3.Error, OSError, ValueError):
            parser.error('Could not open the saved-work library. Check --library or use --no-library; existing data was not replaced.')
    with ThreadingHTTPServer(('127.0.0.1', args.port), DemoHandler) as server:
        label = 'Indexed research' if args.index else 'Paper synthesis' if args.paper else 'Saved-result viewer' if args.result else 'Fixture demo'
        note = 'live indexed synthesis' if args.index else 'live LLM synthesis' if args.paper else 'no live execution'
        print(f'{label}: http://127.0.0.1:{server.server_port} ({note})', flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == '__main__':
    main()
