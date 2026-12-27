import { Cow, ControlFlow, Rc, Parser, Tracker, Option, Some, None, Positions, NamedMatch, NamedMatches, NamedParseResult, MatchedSeq, MatchedSingle, sequence, Success, Failure, Ambiguity, debug_assert, token_name_eq, nonterminal_may_begin_with } from "../../../../src/matcher";
import { DelimSpan, Locs, loc, Variant, Token, TokenKind, Ident, Span, NonterminalKind, Vec, usize, Triple, as_open_token_kind, as_close_token_kind } from "../../../../src/mbe";
import { KleeneOp, TokenTree } from "../mbe.partial";

export const MatcherLoc = {
    Token: loc.Token<{ token: Token }>,
    Sequence: loc.Sequence<{ op: KleeneOp, num_metavar_decls: usize, idx_first_after: usize, next_metavar: usize, seq_depth: usize }>,
    SequenceKleeneOpNoSep: loc.SequenceKleeneOpNoSep<{ op: KleeneOp, idx_first: usize }>,
    SequenceSep: loc.SequenceSep<{ separator: Token }>,
    SequenceKleeneOpAfterSep: loc.SequenceKleeneOpAfterSep<{ idx_first: usize }>,
    MetaVarDecl: loc.MetaVarDecl<{ span: Span, bind: Ident, kind: NonterminalKind, next_metavar: usize, seq_depth: usize }>,
    Eof: loc.Eof,
};
export type MatcherLoc = Variant<typeof MatcherLoc>;

export function compute_locs(matcher: Vec<TokenTree>): Locs<MatcherLoc> {
    function inner(tts: Vec<TokenTree>, locs: Locs<MatcherLoc>, next_metavar: usize, seq_depth: usize) {
        for (let tt of tts) {
            switch (tt.tag) {
                case "Token": {
                    let token = tt.token;
                    if (!(token.kind instanceof Triple) || token.kind.tag !== TokenKind.DocComment) {
                        locs.push(MatcherLoc.Token({ token: token }));
                    }
                    break;
                }
                case "Delimited": {
                    let span = tt.dspan;
                    let delimited = tt.delimited;
                    if (!(span instanceof DelimSpan) || typeof delimited.delim !== "number") throw Error();
                    let open_token = Token.new(as_open_token_kind(delimited.delim), span.open);
                    let close_token = Token.new(as_close_token_kind(delimited.delim), span.close);
                    locs.push(MatcherLoc.Token({ token: open_token }));
                    next_metavar = inner(delimited.tts, locs, next_metavar, seq_depth);
                    locs.push(MatcherLoc.Token({ token: close_token }));
                    break;
                }
                case "Sequence": {
                    let seq = tt.seq;
                    let dummy: MatcherLoc = MatcherLoc.Eof;
                    locs.push(dummy);
                    let next_metavar_orig = next_metavar;
                    let op = seq.kleene.op;
                    let idx_first = locs.len();
                    let idx_seq = idx_first - 1;
                    next_metavar = inner(seq.tts, locs, next_metavar, seq_depth + 1);
                    let separator = seq.separator;
                    if (separator !== null) {
                        locs.push(MatcherLoc.SequenceSep({ separator }));
                        locs.push(MatcherLoc.SequenceKleeneOpAfterSep({ idx_first }));
                    } else {
                        locs.push(MatcherLoc.SequenceKleeneOpNoSep({ op, idx_first }));
                    }
                    locs.set(idx_seq, MatcherLoc.Sequence({ op, num_metavar_decls: seq.num_captures, idx_first_after: locs.len(), next_metavar: next_metavar_orig, seq_depth }));
                    break;
                }
                case "MetaVarDecl": {
                    let {span, name: bind, kind} = tt.decl;
                    locs.push(MatcherLoc.MetaVarDecl({ span, bind, kind, next_metavar: next_metavar, seq_depth }));
                    next_metavar += 1;
                    break;
                }
                default: throw SyntaxError("invalid matcher");
            }
        }
        return next_metavar;
    }
    let locs: Locs<MatcherLoc> = new Locs();
    let next_metavar = 0;
    inner(matcher, locs, next_metavar, 0);
    locs.push(MatcherLoc.Eof);
    return locs;
}

export function count_metavar_decls(matcher: Vec<TokenTree>): usize {
    let sum = 0;
    for (let tt of matcher) {
        switch (tt.tag) {
            case "MetaVarDecl": sum += 1; break;
            case "Sequence": sum += tt.seq.num_captures; break;
            case "Delimited": sum += count_metavar_decls(tt.delimited.tts); break;
            case "Token": sum += 0; break;
            default: throw SyntaxError("invalid matcher");
        }
    }
    return sum;
}

class MatcherPos {
    constructor(public idx: usize, public matches: Rc<Vec<NamedMatch>>) {}
    push_match(metavar_idx: usize, seq_depth: usize, m: NamedMatch) {
        let self = this;
        let matches = Rc.make_mut(self.matches);
        if (seq_depth === 0) {
            debug_assert(metavar_idx === matches.length);
            matches.push(m);
        } else {
            let curr = matches.at(metavar_idx)!;
            for (let i = 0; i < seq_depth - 1; i++) {
                let seq = sequence(curr);
                curr = seq.at(-1)!;
            }
            sequence(curr).push(m);
        }
    }
}

export class TtParser {
    cur_mps: Positions<MatcherPos> = new Positions<MatcherPos>();
    next_mps: Positions<MatcherPos> = new Positions<MatcherPos>();
    empty_matches: Rc<Vec<NamedMatch>> = new Rc<NamedMatch[]>([]);
    found_ambiguity: boolean = false;
    static new() { return new TtParser(); }
    has_no_remaining_items_for_step() {
        let self = this;
        return self.cur_mps.is_empty();
    }
    parse_tt_inner<T extends Tracker>(parser: Cow<Parser>, matcher: Locs<MatcherLoc>, track: T): Option<NamedParseResult> {
        let self = this;
        let mp;
        while ((mp=self.cur_mps.pop())) {
            let result = self.match_one(parser, matcher, mp, track, false);
            if (result) return Some(result);
        }
        if (self.next_mps.is_empty()) {
            track.failure(parser);
            return Some(Failure);
        }
        self.cur_mps.append(self.next_mps);
        parser.to_mut().bump();
        return None;
    }
    match_one<T extends Tracker>(parser: Cow<Parser>, matcher: Locs<MatcherLoc>, mp: MatcherPos, track: T, checking_for_ambiguity: boolean): Option<NamedParseResult> {
        let self = this;
        let matcher_loc = matcher.at(mp.idx);
        track.before_match_loc(self, matcher_loc);
        let token = parser.token;
        switch (matcher_loc.tag) {
            case "Token": {
                let { token:t } = matcher_loc.data;
                if (token_name_eq(t, token)){
                    track.matched_one(parser, mp.idx);
                    mp.idx += 1;
                    self.next_mps.push(mp);
                }
                break;
            }
            case "Sequence": {
                let { op, num_metavar_decls, idx_first_after, next_metavar, seq_depth } = matcher_loc.data;
                for (let metavar_idx = next_metavar; metavar_idx < next_metavar + num_metavar_decls; metavar_idx++) {
                    mp.push_match(metavar_idx, seq_depth, MatchedSeq([]));
                }
                if (op === KleeneOp.ZeroOrMore || op === KleeneOp.ZeroOrOne){
                    self.cur_mps.push(new MatcherPos(idx_first_after, Rc.clone(mp.matches)));
                }
                mp.idx += 1;
                self.cur_mps.push(mp);
                break;
            }
            case "SequenceKleeneOpNoSep": {
                let { op, idx_first } = matcher_loc.data;
                let ending_mp = new MatcherPos(mp.idx+1, Rc.clone(mp.matches));
                self.cur_mps.push(ending_mp);
                if (op !== KleeneOp.ZeroOrOne){
                    mp.idx = idx_first;
                    self.cur_mps.push(mp);
                }
                break;
            }
            case "SequenceSep": {
                let { separator } = matcher_loc.data;
                let ending_mp = new MatcherPos(mp.idx+2, Rc.clone(mp.matches));
                self.cur_mps.push(ending_mp);
                if (token_name_eq(token, separator)){
                    track.matched_one(parser, mp.idx);
                    mp.idx += 1;
                    self.next_mps.push(mp);
                }
                break;
            }
            case "SequenceKleeneOpAfterSep": {
                let { idx_first } = matcher_loc.data;
                mp.idx = idx_first;
                self.cur_mps.push(mp);
                break;
            }
            case "MetaVarDecl": {
                let { kind, next_metavar, seq_depth } = matcher_loc.data;
                if (!nonterminal_may_begin_with(kind, token)){
                    return None;
                }
                debug_assert(parser.token.kind !== TokenKind.Eof, kind+" should not accept EOF tokens");
                track.matched_one(parser, mp.idx);
                let result = self.check_for_ambiguity(parser, matcher, track, checking_for_ambiguity);
                if (result !== undefined) {
                    return result;
                }
                let nt = parser.to_mut().parse_nonterminal(kind);
                mp.push_match(next_metavar, seq_depth, MatchedSingle(nt));
                mp.idx += 1;
                self.cur_mps.push(mp);
                break;
            }
            case "Eof": {
                debug_assert(mp.idx === matcher.len() - 1);
                if (token.kind !== TokenKind.Eof){
                    return None;
                }
                track.matched_one(parser, mp.idx);
                let result = self.check_for_ambiguity(parser, matcher, track, checking_for_ambiguity);
                if (result !== undefined) {
                    return result;
                }
                let matches = Rc.unwrap_or_clone(mp.matches).into_iter();
                return Some(Success(self.nameize(matcher, matches)));
            }
        }
        return None;
    }
    check_for_ambiguity<T extends Tracker>(parser: Cow<Parser>, matcher: Locs<MatcherLoc>, track: T, checking_for_ambiguity: boolean): ControlFlow<Option<NamedParseResult>> {
        let self = this;
        if (checking_for_ambiguity) {
            self.found_ambiguity = true;
            return ControlFlow.Break(None);
        }
        debug_assert(!self.found_ambiguity);
        let mp;
        while ((mp=self.cur_mps.pop())) {
            let result = self.match_one(parser, matcher, mp, track, true);
            debug_assert(result === null);
        }
        if (self.found_ambiguity || !self.next_mps.is_empty()) {
            self.found_ambiguity = false;
            track.ambiguity(parser);
            return ControlFlow.Break(Some(Ambiguity));
        }
        return ControlFlow.Continue();
    }
    parse_tt<T extends Tracker>(parser: Cow<Parser>, matcher: Locs<MatcherLoc>, track: T): NamedParseResult {
        let self = this;
        self.cur_mps.clear();
        self.cur_mps.push(new MatcherPos(0, Rc.clone(self.empty_matches)));
        while (true) {
            debug_assert(!self.cur_mps.is_empty());
            self.next_mps.clear();
            let res = self.parse_tt_inner(parser, matcher, track);
            if (res) return res;
        }
    }
    nameize(matcher: Locs<MatcherLoc>, res: Vec<NamedMatch>): NamedMatches {
        let ret_val = new Map<string, NamedMatch>();
        let index = 0;
        for (let i = 0; i < matcher.len(); i++) {
            let loc = matcher.at(i);
            if (loc.tag === "MetaVarDecl") {
                let bind = loc.data.bind;
                if (ret_val.has(bind.name)) throw SyntaxError("duplicate meta-variable binding went undetected at macro definition");
                ret_val.set(bind.name, res.at(index++)!);
            }
        }
        return ret_val;
    }
}
