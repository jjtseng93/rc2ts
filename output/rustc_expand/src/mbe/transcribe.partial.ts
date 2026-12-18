import { token, Delimiter, Token, DelimSpacing, DelimSpan, Spacing, TokenStream, TokenTree, FxHashMap, PResult, pluralize, ParseNtResult, ParseSess, LocalExpnId, Transparency, Ident, MacroRulesNormalizedIdent, Span, SmallVec, Results, Repeats, smallvec, MacroVarStillRepeating, MetaVarsDifSeqMatchers, MustRepeatOnce, NamedMatch, assertSpan, Size, FrameKind, Marker, Vec, usize, Option, None, Ok, Repeat, format, from_ast_ident, maybe_use_metavar_location } from "../../../../src/transcribe";
import * as mbe from "../mbe.partial";
import { KleeneOp } from "../mbe.partial";

interface TranscrCtx {
    psess: ParseSess,
    interp: FxHashMap<MacroRulesNormalizedIdent, NamedMatch>,
    marker: Marker,
    stack: SmallVec<Frame>,
    repeats: Repeats,
    result: Vec<TokenTree>,
    result_stack: Results,
}

class Frame {
    constructor(public tts: mbe.TokenTree[], public idx: usize, public kind: FrameKind) {}
    static new_delimited(src: mbe.Delimited, span: DelimSpan, spacing: DelimSpacing): Frame {
        return new Frame(src.tts, 0, FrameKind.Delimited(src.delim, span, spacing));
    }
    static new_sequence(src: mbe.SequenceRepetition, sep: Option<Token>, kleene_op: KleeneOp): Frame {
        return new Frame(src.tts, 0, FrameKind.Sequence(sep, kleene_op));
    }
    next(): Option<mbe.TokenTree> {
        let self = this;
        let res = self.tts.at(self.idx);
        self.idx += 1;
        return res ?? None;
    }
}

export function transcribe(psess: ParseSess, interp: FxHashMap<MacroRulesNormalizedIdent,NamedMatch>, src: mbe.Delimited, src_span: DelimSpan, transparency: Transparency, expand_id: LocalExpnId): PResult<TokenStream> {
    if (!src.tts.length) {
        return Ok(TokenStream.default());
    }
    let tscx: TranscrCtx = {
        psess,
        interp,
        marker: new Marker(expand_id, transparency),
        repeats: new Repeats(),
        stack: smallvec(Frame.new_delimited(src, src_span, DelimSpacing.new(Spacing.Alone, Spacing.Alone))),
        result: Vec.new(),
        result_stack: new Results(),
    };
    while (true) {
        let tree = tscx.stack.last_mut().unwrap().next();
        if (!tree) {
            let frame = tscx.stack.last_mut().unwrap();
            if (frame.kind.tag === "Sequence") {
                let sep = frame.kind.sep;
                let repeat = tscx.repeats.last_mut().unwrap();
                repeat.idx += 1;
                if (repeat.idx < repeat.len) {
                    frame.idx = 0;
                    if (sep) {
                        tscx.result.push(TokenTree.Token(sep, Spacing.Alone));
                    }
                    continue;
                }
            }
            let kind = tscx.stack.pop().unwrap().kind;
            if (kind.tag === "Sequence") {
                tscx.repeats.pop();
            } else {
                const { delim, span } = kind;
                let spacing = kind.spacing;
                if (delim === Delimiter.Bracket) {
                    spacing = DelimSpacing.new(spacing.open, Spacing.Alone);
                }
                if (tscx.result_stack.is_empty()) {
                    return Ok(TokenStream.new(tscx.result));
                }
                let tree = TokenTree.Delimited(span, spacing, delim, TokenStream.new(tscx.result));
                tscx.result = tscx.result_stack.pop().unwrap();
                tscx.result.push(tree);
            }
            continue;
        }
        switch (tree.tag) {
            case "Sequence": {
                let seq = tree, seq_rep = tree.seq;
                transcribe_sequence(tscx, seq, seq_rep, interp);
                break;
            }
            case "MetaVar": {
                let {span: sp, ident: original_ident} = tree;
                transcribe_metavar(tscx, sp, original_ident);
                break;
            }
            case "Delimited": {
                let {dspan: span, spacing, delimited} = tree;
                assertSpan(span);
                tscx.marker.mark_span(span.open);
                tscx.marker.mark_span(span.close);
                tscx.stack.push(Frame.new_delimited(delimited, span, spacing));
                tscx.result_stack.push(tscx.result);
                tscx.result = Vec.new();
                break;
            }
            case "Token": {
                let {token} = tree;
                tscx.marker.mark_span(token.span);
                let tt = TokenTree.Token(token, Spacing.Alone);
                tscx.result.push(tt);
                break;
            }
            case "MetaVarDecl": {
                throw Error("unexpected `TokenTree::MetaVarDecl`");
            }
        }
    }
}

function transcribe_sequence(tscx: TranscrCtx, seq: mbe.TokenTree, seq_rep: mbe.SequenceRepetition, interp: FxHashMap<MacroRulesNormalizedIdent,NamedMatch>): PResult<void> {
    let dcx = tscx.psess.dcx();
    let size = lockstep_iter_size(seq, tscx.interp, tscx.repeats);
    if (size === LockstepIterSize_Unconstrained) throw SyntaxError("no repeating variable");
    if (seq.tag !== "Sequence") throw Error();
    let sp = seq.dspan;
    if (size.msg) throw dcx.create_err(MetaVarsDifSeqMatchers({span: sp.entire(), msg: size.msg}));
    let len = size.len;
    if (len === 0) {
        if (seq.seq.kleene.op === KleeneOp.OneOrMore) {
            throw dcx.create_err(MustRepeatOnce({span: sp.entire()}));
        }
    } else {
        tscx.repeats.push(new Repeat(0, len));
        tscx.stack.push(Frame.new_sequence(seq_rep, seq_rep.separator, seq_rep.kleene.op));
    }
}

function transcribe_metavar(tscx: TranscrCtx, sp: Span, original_ident: Ident): PResult<void> {
    let dcx = tscx.psess.dcx();
    let ident = MacroRulesNormalizedIdent.new(original_ident);
    let cur_matched = lookup_cur_matched(ident, tscx.interp, tscx.repeats);
    if (!cur_matched) {
        tscx.marker.mark_span(sp);
        tscx.marker.mark_span(original_ident.span);
        tscx.result.push(TokenTree.token_joint_hidden(token.Dollar, sp));
        tscx.result.push(TokenTree.Token(from_ast_ident(original_ident), Spacing.Alone));
        return;
    }
    let pnr = cur_matched.nt;
    if (!pnr) throw dcx.create_err(MacroVarStillRepeating({span: sp, ident}));
    transcribe_pnr(tscx, sp, pnr);
}

function transcribe_pnr(tscx: TranscrCtx, sp: Span, pnr: ParseNtResult): PResult<void> {
    let tt = maybe_use_metavar_location(tscx.psess, tscx.stack, sp, pnr, tscx.marker);
    tscx.result.push(tt);
}

function lookup_cur_matched(ident: MacroRulesNormalizedIdent, interpolations: FxHashMap<MacroRulesNormalizedIdent,NamedMatch>, repeats: Repeats): Option<NamedMatch> {
    let matched = interpolations.get(ident);
    if (!matched) return None;
    for (let {idx} of repeats.iter()) {
        if (!matched.seq) break;
        let ads: NamedMatch[] = matched.seq;
        matched = ads.at(idx);
        if (!(matched instanceof NamedMatch)) throw Error();
    }
    return matched;
}

class LockstepIterSize extends Size {
    with(other: LockstepIterSize): LockstepIterSize {
        let self = this;
        if (self === LockstepIterSize_Unconstrained) return other;
        if (self.msg) return self;
        let { len: l_len, id: l_id } = self;
        if (other === LockstepIterSize_Unconstrained) return self;
        if (other.msg) return other;
        let { len: r_len, id: r_id } = other;
        if (l_len === r_len) return self;
        let msg = format("meta-variable `{}` repeats {} time{}, but `{}` repeats {} time{}", l_id, l_len, pluralize(l_len), r_id, r_len, pluralize(r_len));
        return LockstepIterSize.Contradiction(msg);
    }
}

const LockstepIterSize_Unconstrained = new LockstepIterSize(0, "", "");

function lockstep_iter_size(tree: mbe.TokenTree, interpolations: FxHashMap<MacroRulesNormalizedIdent,NamedMatch>, repeats: Repeats): LockstepIterSize {
    switch (tree.tag) {
        case "Delimited": {
            let delimited = tree.delimited;
            let size = LockstepIterSize_Unconstrained;
            for (let tt of delimited.tts) {
                size = size.with(lockstep_iter_size(tt, interpolations, repeats));
            }
            return size;
        }
        case "Sequence": {
            let seq = tree.seq;
            let size = LockstepIterSize_Unconstrained;
            for (let tt of seq.tts) {
                size = size.with(lockstep_iter_size(tt, interpolations, repeats));
            }
            return size;
        }
        case "MetaVar":
        case "MetaVarDecl": {
            let name = MacroRulesNormalizedIdent.new(tree.tag === "MetaVar" ? tree.ident : tree.decl.name);
            let matched = lookup_cur_matched(name, interpolations, repeats);
            if (matched && matched.seq) {
                let ads = matched.seq;
                return LockstepIterSize.Constraint(ads.length, name);
            }
            return LockstepIterSize_Unconstrained;
        }
        case "Token": return LockstepIterSize_Unconstrained;
    }
}
