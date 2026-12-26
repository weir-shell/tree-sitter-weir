// tree-sitter-weir — a RENDERER, not a second parser.
//
// The one truth for what weir accepts is `weir check`'s pipeline
// (SEMANTICS.md); this grammar's only job is better-than-grey
// highlighting in tree-sitter consumers (Helix, Zed, forges). It
// over-accepts freely and does not replicate the assembler's
// logical-line reconstruction — a continuation line may highlight as
// a fresh statement. Never cite it as the language definition.

module.exports = grammar({
  name: 'weir',

  extras: $ => [/[ \t\r\n]/, $.comment],

  // external scanner: `'a` (type param) vs `'echo x'` (command raw string),
  // plus the districts — yaml [D:yaml-district] marker/key/text tokens,
  // heredoc [D:text-block] marker/text/hole tokens, and the zero-width
  // `_district_end` that carries the district-exit state flip for both
  externals: $ => [$.type_param, $.yaml_marker, $.yaml_key, $.yaml_text, $.yaml_for, $.yaml_hole, $.heredoc_marker, $.heredoc_text, $.heredoc_hole, $._district_end],

  word: $ => $.identifier,

  rules: {
    source_file: $ => repeat($._item),

    _item: $ =>
      choice(
        $.hash_line,
        $.attribute,
        $.let_head,
        $.type_head,
        alias('pub', $.identifier),
        $.within_head,
        $.keyword,
        $.boolean,
        $.interp_string,
        $.raw_verbatim,
        $.string,
        $.type_param,
        $.raw_string,
        $.splat,
        $.sigil,
        $.splice,
        $.bang_sigil,
        $.adapter,
        $.yaml_marker,
        $.yaml_key,
        $.yaml_text,
        $.yaml_for,
        $.yaml_hole,
        $.heredoc_marker,
        $.heredoc_text,
        $.heredoc_hole,
        $._district_end,
        $.number,
        $.constructor,
        $.identifier,
        $.operator,
        $.punctuation,
        $.stray,
      ),

    // `//` comments; `//` mid-token is NOT a comment in weir (URLs
    // pass through) — approximated here by requiring a boundary
    // before, via extras ordering (good enough for a renderer)
    comment: _ => token(seq('//', /.*/)),

    // shebang and mode lines (`#!/usr/bin/env weir`, `#loose`)
    hash_line: _ => token(prec(1, seq('#', /.*/))),

    attribute: _ => token(choice('[<', '>]')),

    // higher precedence than the bare `let`/`type` keyword fallback
    // (the fallback still fires for `let (a, b) = ...` patterns)
    let_head: $ =>
      prec.right(2, seq(optional('pub'), 'let', field('name', choice($.identifier, alias('pub', $.identifier), '_')))),

    type_head: $ => prec.right(2, seq(optional('pub'), 'type', field('name', $.constructor))),

    // within <kind>: the kind is part of the FORM (a closed set), not a
    // name the user wrote [D:within-kinds] — the let_head shape, with
    // precedence over the bare `within` keyword fallback
    within_head: $ => prec.right(2, seq('within', field('kind', $.within_kind))),

    within_kind: _ => choice('tmp', 'cd', 'env', 'lock', 'proc', 'serve'),

    keyword: _ =>
      choice(
        'in',
        'function',
        'fun',
        'match',
        'with',
        'type',
        'let',
        'of',
        'if',
        'then',
        'elif',
        'else',
        'when',
        'rec',
        'mutable',
        'from',
        'to',
        'for',
        'pfor',
        'do',
        'module',
        'import',
        'within',
        'retry',
        'poll',
        'repeat',
        'until',
        'always',
        'return',
        'try',
        // the pipe-tail form `e |> orFail` / `e |> orFail "msg"` — the
        // first camelCase keyword; the identifier token admits it
        'orFail',
        'while',
        // the pure region head [D:pure-stage1] — a standalone kind,
        // never `within pure`, so it rides keywords not within_kind
        'pure',
        // readonly and plan — standalone block heads like pure, never
        // `within readonly`/`within plan` [D:pure-stage2][D:plan-apply].
        // NB: no parens in this comment — the currency extractor reads
        // choice up to the first close-paren.
        'readonly',
        'plan',
      ),

    boolean: _ => choice('true', 'false'),

    // escapes [lexical]: \" \\ \n \t \e and \u{X..} — 1-6 hex digits,
    // one token so the brace never reads as text
    string: $ =>
      seq('"', repeat(choice($.string_text, $.string_escape)), token.immediate('"')),

    string_text: _ => token.immediate(prec(1, /[^"\\]+/)),
    string_escape: _ => token.immediate(/\\(u\{[0-9A-Fa-f]{1,6}\}|.)/),

    // @"..." verbatim [D:raw-strings]: a backslash is an ORDINARY char (NOT
    // an escape — the regular-string `\\.` rule does not belong here), the
    // ONLY escape is "" for a literal quote, and the string closes on the
    // first lone ". Without this, @"\" mis-scanned as an escaped quote and
    // swallowed the rest of the file (Zed/tree-sitter only; TextMate had it).
    raw_verbatim: _ => token(seq('@"', repeat(choice(/[^"]/, '""')), '"')),

    raw_string: _ => token(seq("'", /[^'\n]*/, "'")),

    // $"text {hole} text" — holes hold expressions; loose interior
    interp_string: $ =>
      seq(
        '$"',
        repeat(choice($.interp_text, $.interp_escape, $.interp_hole)),
        token.immediate('"'),
      ),

    interp_text: _ => token.immediate(prec(1, /[^"{}\\]+/)),
    // `\u{…}` is ONE escape token: longest-match beats the two-char `\\.`
    // so its `{` never opens a hole
    interp_escape: _ => token.immediate(choice('{{', '}}', /\\u\{[0-9A-Fa-f]{1,6}\}/, /\\./)),
    // holes hold expressions, quoted strings included. The FIRST hole
    // atom must not be `{`: `{{` is the literal-brace escape (interp_escape
    // above), and without this guard the hole's `{` opener greedily eats a
    // `{{ … }}` literal-brace run as a hole (`{{a}}` scanned as hole `{{a}`
    // + a stray `}`) — the recorded showcase nit, now closed. An expression
    // hole never starts with a bare `{` in practice (a record literal rides
    // a leading space); an empty `{}` hole is not a weir hole either.
    interp_hole: _ =>
      token.immediate(
        seq(
          '{',
          choice(/[^}"{]/, seq('"', /[^"]*/, '"')),
          repeat(choice(/[^}"]/, seq('"', /[^"]*/, '"'))),
          '}',
        ),
      ),

    // $@name / $@( — the argv splat; $*name / $*( — the join splice
    splat: _ =>
      token(choice(/\$[@*][A-Za-z_][A-Za-z0-9_]*/, '$@(', '$*(')),

    // $( capture opener; $e( env-capture (glued)
    sigil: _ => token(choice('$(', /\$[A-Za-z_][A-Za-z0-9_]*\(/)),

    // $name splice (argv / interpolation-adjacent)
    splice: _ => token(/\$[A-Za-z_][A-Za-z0-9_]*/),

    // !( effect opener; !e( env-effect (glued)
    bang_sigil: _ => token(choice('!(', /![A-Za-z_][A-Za-z0-9_]*\(/)),

    // `from`/`to` + an adapter word as ONE internal token, coloured whole:
    // the adapter is part of the FORM, not a name [D:form-word-hover]. For
    // `yaml` this doubles as the district exclusion — longest-match at the
    // `to`/`from` boundary means the external scanner is never consulted at
    // the `yaml` position, so an adapter can never open a district
    // [D:yaml-district].
    // the optional `stream` modifier rides the token [D:wire-unions]:
    // `from yaml stream` / `to yaml stream` colour whole, mirroring the
    // tmLanguage/micro adapter rule (over-colouring `from json stream`
    // is harmless — the checker rejects that spelling)
    adapter: _ => token(prec(3, seq(choice('to', 'from'), /[ \t]+/, choice('jsonl', 'json', 'table', 'toml', 'yaml', 'xml', 'csv', 'node'), optional(seq(/[ \t]+/, 'stream'))))),

    number: _ => token(/\d+/),

    constructor: _ => token(/[A-Z][A-Za-z0-9_]*/),

    identifier: _ => token(/[a-z_][A-Za-z0-9_]*/),

    operator: _ =>
      choice(
        '|>',
        '>>',
        '->',
        '::',
        '==',
        '!=',
        '<=',
        '>=',
        '&&',
        '||',
        '..',
        '|',
        '=',
        '<',
        '>',
        '+',
        '-',
        '*',
        '/',
        '%',
        '^',
        '.',
        '_',
      ),

    // '{|' / '|}' one token each [D:anon-records] — longest-match wins
    // over '{' + the '|' operator, so the pair never paints as a pipe
    punctuation: _ => choice('{|', '|}', '(', ')', '[', ']', '{', '}', ';', ',', ':'),

    // single-char fallback: command argv holds nearly any character
    // (--flags, paths, globs, ~, ?) — a stray never becomes ERROR
    stray: _ => token(prec(-2, /[^ \t\r\n]/)),
  },
});
