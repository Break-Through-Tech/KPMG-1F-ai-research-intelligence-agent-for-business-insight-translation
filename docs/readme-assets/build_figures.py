"""Render the KPMG AI Studio README SVGs using only the Python standard library."""

import argparse
from collections import Counter
from hashlib import sha256
from html import escape
import json
from pathlib import Path


HERE = Path(__file__).resolve().parent
STYLE = """
svg {
  --paper:#ffffff; --wash:#edf4fe; --ink:#102943; --sub:#3d5873;
  --edge:#bdcede; --grid:#dce6f1; --blue:#124e9c; --pale:#90b4e0;
  font-family:system-ui, 'Segoe UI', Arial, sans-serif;
}
@media (prefers-color-scheme: dark) {
  svg {
    --paper:#101d2b; --wash:#172c44; --ink:#edf5ff; --sub:#c0d1e4;
    --edge:#496078; --grid:#344b61; --blue:#a1c7ff; --pale:#4e79a4;
  }
}
text { fill:var(--ink) }
.paper { fill:var(--paper); stroke:var(--edge) }
.wash { fill:var(--wash); stroke:var(--edge) }
.rule { fill:none; stroke:var(--edge) }
.grid { fill:none; stroke:var(--grid) }
.arrow { fill:none; stroke:var(--blue); stroke-width:2; marker-end:url(#tip) }
.dot { fill:var(--blue) }
.ghost { fill:var(--paper); stroke:var(--blue); stroke-width:2 }
.bar { fill:var(--blue) }
.baseline { fill:var(--pale) }
.quiet { fill:var(--sub) }
.accent { fill:var(--blue) }
.overline { fill:var(--blue); font-weight:700; letter-spacing:2px }
.strong { font-weight:700 }
.herowhite { fill:#f5f9ff }
.heroice { fill:#bcdbff }
"""


def label(x, y, value, size=20, style='', align='start'):
    return (f'<text x="{x}" y="{y}" class="{style}" font-size="{size}" '
            f'text-anchor="{align}">{escape(str(value))}</text>')


def box(x, y, width, height, style='paper', radius=8):
    return f'<rect x="{x}" y="{y}" width="{width}" height="{height}" rx="{radius}" class="{style}"/>'


def trace(path, style='rule'):
    return f'<path d="{path}" class="{style}"/>'


def write(name, title, description, width, height, body):
    start = (f'<svg xmlns="http://www.w3.org/2000/svg" role="img" '
             f'aria-labelledby="title desc" viewBox="0 0 {width} {height}" width="{width}" height="{height}">')
    markup = [
        start, f'<title id="title">{escape(title)}</title><desc id="desc">{escape(description)}</desc>',
        f'<style>{STYLE}</style>',
        '<defs><marker id="tip" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="5" '
        'markerHeight="5" orient="auto"><path d="M1 1L7 4L1 7" fill="none" stroke="var(--blue)" '
        'stroke-width="1.2"/></marker></defs>',
        *body, '</svg>',
    ]
    (HERE / name).write_text('\n'.join(markup) + '\n', encoding='utf-8')


def plate(height, category, title):
    return [box(1, 1, 678, height - 2, radius=16),
            label(28, 40, category, 17, 'overline'), label(28, 82, title, 32, 'strong')]


def card(x, y, width, title, subtitle, style='paper'):
    return [box(x, y, width, 64, style), label(x + 14, y + 27, title, 20, 'strong'),
            label(x + 14, y + 50, subtitle, 17, 'quiet')]


def hero():
    artwork = [
        '<rect x="1" y="1" width="898" height="290" rx="18" fill="#0b2547" stroke="#537ba4"/>',
        '<path d="M44 65H57L63 55H82M44 75H62L68 86H82" fill="none" stroke="#8ec9ff" stroke-width="2.5"/>',
        '<rect x="36" y="61" width="8" height="18" rx="2" fill="#8ec9ff"/>',
        '<rect x="82" y="50" width="12" height="12" rx="2" fill="none" stroke="#8ec9ff" stroke-width="2.5"/>',
        '<rect x="82" y="80" width="12" height="12" rx="2" fill="none" stroke="#8ec9ff" stroke-width="2.5"/>',
        label(110, 77, 'KPMG · AI STUDIO', 20, 'heroice strong'),
        label(36, 144, 'AI Research', 64, 'herowhite strong'),
        label(36, 208, 'Intelligence', 64, 'herowhite strong'),
        label(40, 242, 'From cited research to business decisions', 23, 'heroice'),
        '<path d="M36 263H864" stroke="#527ba8"/>',
        '<path d="M570 76H598V220H570" fill="none" stroke="#5c89bc" stroke-width="2"/>',
    ]
    for y, name in [(87, 'Paper'), (139, 'Passage'), (191, 'Finding')]:
        artwork.extend([
            f'<rect x="616" y="{y - 27}" width="204" height="38" rx="6" fill="#163e6b" stroke="#6793c0"/>',
            f'<path d="M598 {y - 8}H616" stroke="#8ec9ff" stroke-width="2"/>',
            f'<circle cx="640" cy="{y - 8}" r="4" fill="#8ec9ff"/>',
            label(658, y, name, 23, 'herowhite strong'),
        ])
    write('research-intelligence-hero.svg', 'KPMG AI Studio | AI Research Intelligence',
          'From cited research to business decisions. Papers lead to passages and traceable findings.',
          900, 292, artwork)


def diagrams():
    arch = plate(418, 'SYSTEM ARCHITECTURE', 'From papers to the Research Desk')
    arch += [box(24, 108, 302, 280, 'wash', 12), box(354, 108, 302, 280, 'wash', 12),
             label(38, 137, 'Offline preparation', 20, 'strong'),
             label(368, 137, 'Live request', 20, 'strong')]
    arch += card(38, 152, 274, 'Versioned arXiv papers', 'HTML and PDF sources')
    arch += card(38, 232, 274, 'Extract and index', 'Text, tables and MiniLM vectors')
    arch += card(38, 312, 274, 'Approved local index', 'Records, views and vectors')
    arch += card(368, 152, 274, 'Resolve the question', 'Context and business intent')
    arch += card(368, 232, 274, 'Select source evidence', 'Hybrid search and reranking')
    arch += card(368, 312, 274, 'Research Desk', 'Cited answer, insights and review')
    arch += [trace('M176 216V231', 'arrow'), trace('M176 296V311', 'arrow'),
             trace('M506 216V231', 'arrow'), trace('M506 296V311', 'arrow'),
             trace('M313 344H340V264H367', 'arrow')]
    write('system-architecture.svg', 'AI research system architecture',
          'Offline ingestion builds the approved index. Live requests resolve context, retrieve source evidence '
          'from the index and surface the accepted result in Research Desk.', 680, 418, arch)

    flow = plate(362, 'RESEARCH WORKFLOW', 'What reaches the saved brief')
    flow += card(24, 112, 196, 'Evidence packet', 'Source IDs and quotes')
    flow += card(242, 112, 196, 'Draft and review', 'Two Flash-Lite calls')
    flow += card(460, 112, 196, 'Validate claims', 'Python evidence checks', 'wash')
    flow += [trace('M221 144H241', 'arrow'), trace('M439 144H459', 'arrow'),
             trace('M558 177V229', 'arrow'), trace('M558 198H162V229', 'arrow')]
    flow += card(24, 230, 276, 'Record gaps', 'Withhold unsupported claims')
    flow += card(368, 230, 288, 'Save accepted findings', 'Cited answer and limitations', 'wash')
    flow += [trace('M24 314H656', 'rule'),
             label(28, 342, 'Optional business insight and human review follow the saved answer.', 19, 'quiet')]
    write('research-workflow.svg', 'AI research workflow',
          'Standard S2 drafts from the evidence packet and reviews in a separate call. Python validation '
          'routes unsupported claims to recorded gaps and accepted findings to the saved brief. '
          'Business insights and human review follow the saved research.', 680, 362, flow)


def read_corpus(path):
    digest, records, papers = sha256(), Counter(), set()
    with path.open('rb') as stream:
        for line in stream:
            digest.update(line)
            record = json.loads(line)
            papers.add(record['arxiv_id'])
            kind = 'table_rows' if record.get('table_id') else 'text_passages'
            records[kind] += 1
    return {'parents_sha256': digest.hexdigest(), **records,
            'first_submission_year': dict(Counter('20' + paper[:2] for paper in papers))}


def eda(corpus):
    text, tables = corpus['text_passages'], corpus['table_rows']
    total = text + tables
    split = 624 * text / total
    description = f'{text:,} text records and {tables:,} structured table rows in {total:,} indexed parents.'
    bars = plate(278, 'CORPUS COMPOSITION', 'What the index can cite')
    bars += [label(28, 115, f'{total:,} parent records in the approved index', 21, 'quiet'),
             box(28, 139, 624, 32, 'baseline', 4),
             box(28 + split, 139, 624 - split, 32, 'bar', 4),
             trace(f'M{28 + split:.2f} 140V170', 'paper'),
             label(28, 207, f'{text:,} text passages', 22, 'strong'),
             label(652, 207, f'{tables:,} table rows', 22, 'strong', 'end'),
             label(28, 247, 'Table rows make up just over half of the citable index.', 20, 'quiet')]
    write('eda-record-types.svg', 'What the index can cite', description, 680, 278, bars)

    years = corpus['first_submission_year']
    count = sum(years.values())
    chart = plate(332, 'CORPUS COVERAGE', 'When the papers were submitted')
    chart += [label(28, 115, f'Year of first arXiv submission · {count} papers', 21, 'quiet'),
              trace('M28 244H652', 'rule')]
    for center, (year, value) in zip((133, 340, 547), sorted(years.items())):
        bar = value * 2.5
        chart += [box(center - 52, 244 - bar, 104, bar, 'bar', 4),
                  label(center, 234 - bar, value, 23, 'strong', 'middle'),
                  label(center, 272, year, 20, 'strong', 'middle')]
    chart += [label(28, 309, '2026 is a partial year in this curated snapshot.', 20, 'quiet')]
    write('eda-paper-years.svg', 'When the papers were submitted',
          ', '.join(f'{year}: {value} papers' for year, value in sorted(years.items()))
          + '. The 2026 bar reflects part of the year.', 680, 332, chart)


def benchmark(data):
    possible = data['possible']
    x0, width = 186, 400
    target = x0 + width * data['target_percent'] / 100
    bench = plate(330, 'FRESH-V3 BENCHMARK', 'Research answer completeness')
    bench += [label(28, 115, f'Share of required points · {data["questions"]} frozen questions', 20, 'quiet'),
              trace(f'M{target:g} 152V260', 'rule'),
              label(target, 145, f'{data["target_percent"]}% target', 17, 'accent strong', 'middle')]
    for index, (name, key, style) in enumerate([
        ('Baseline B0', 'baseline', 'baseline'), ('Standard S2', 'standard_s2', 'bar')
    ]):
        value = data[key]
        y = 180 + index * 55
        end = width * value / possible
        bench += [label(28, y + 19, name, 20, 'strong'),
                  box(x0, y, end, 25, style, 4),
                  label(650, y + 19, f'{value:g}/{possible}', 20, 'strong', 'end')]
    bench += [trace(f'M{x0} 274H{x0 + width}', 'rule'),
              label(x0, 300, '0%', 16, 'quiet', 'middle'),
              label(x0 + width, 300, '100%', 16, 'quiet', 'middle'),
              label(28, 300, 'Completeness', 17, 'quiet')]
    write('benchmark-fresh-v3.svg', 'Fresh-v3 completeness',
          f'Baseline B0 scored {data["baseline"]:g} of {possible}, Standard S2 scored '
          f'{data["standard_s2"]:g} of {possible}. Both were below the {data["target_percent"]}% target.',
          680, 330, bench)


def qwen(data):
    comparison = plate(398, 'QWEN DEVELOPMENT EVALUATION', 'What the LoRA adapter changed')
    left, length = 210, 244
    comparison += [label(28, 118, 'Pass rates on the same development checks', 20, 'quiet'),
                   label(516, 155, 'Untuned', 17, 'quiet', 'middle'),
                   label(615, 155, 'LoRA', 17, 'quiet', 'middle')]
    for x in (left, left + length / 2, left + length):
        comparison.append(trace(f'M{x:g} 171V328', 'grid'))
    for index, (name, base, adapter, max_score) in enumerate(data['checks']):
        y = 186 + index * 44
        a, b = (left + length * score / max_score for score in (base, adapter))
        comparison += [
            label(28, y + 7, name, 20, 'strong'),
            trace(f'M{a:.2f} {y}H{b:.2f}', 'rule'),
            f'<circle cx="{a:.2f}" cy="{y}" r="6" class="ghost"/>',
            f'<path d="M{b:.2f} {y - 4}l4 4l-4 4l-4-4z" class="dot"/>',
            label(516, y + 7, f'{base}/{max_score}', 21, 'quiet', 'middle'),
            label(615, y + 7, f'{adapter}/{max_score}', 21, 'strong', 'middle'),
        ]
    comparison += [label(left, 353, '0%', 16, 'quiet', 'middle'),
                   label(left + length / 2, 353, '50%', 16, 'quiet', 'middle'),
                   label(left + length, 353, '100%', 16, 'quiet', 'middle'),
                   label(28, 379, 'Partially supported questions remained difficult.', 20, 'quiet')]
    write('qwen-model-comparison.svg', 'Qwen development check comparison',
          '; '.join(f'{n}: untuned {a} of {d}, LoRA {b} of {d}' for n, a, b, d in data['checks']),
          680, 398, comparison)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('parents', nargs='?', type=Path, help='Optional approved index for EDA verification')
    args = parser.parse_args()
    data = json.loads((HERE / 'figure-data.json').read_text(encoding='utf-8'))
    if args.parents and read_corpus(args.parents) != data['corpus']:
        raise ValueError('The parent index hash or EDA counts differ from the approved demo-100 snapshot.')
    hero()
    diagrams()
    eda(data['corpus'])
    benchmark(data['fresh_v3'])
    qwen(data['qwen'])


if __name__ == '__main__':
    main()
