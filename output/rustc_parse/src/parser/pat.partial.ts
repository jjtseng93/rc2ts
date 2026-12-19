import { BindingMode, Pat, PatKind } from "../../../rustc_ast/src/ast.partial";
import { Span, Ident, DUMMY_NODE_ID, PResult, Option, Box, Ok, unsupported as err } from "../../../../src/ast";
import { Some, None } from "../../../../src/compat";
import { TokenKind as token } from "../../../rustc_ast/src/token.partial";
import { exp } from "./token_type.partial";
import { Parser as Base } from "./attr.partial";

export enum Expected {
    ParameterName,
    ArgumentName,
    Identifier,
    BindingPattern,
}

export enum RecoverComma {
    Yes,
    No,
}

export enum RecoverColon {
    Yes,
    No,
}

export enum CommaRecoveryMode {
    LikelyTuple,
    EitherTupleOrPipe,
}

export enum PatternLocation {
    LetBinding,
    FunctionParameter,
}

export class Parser extends Base {
    parse_pat_no_top_alt(expected: Option<Expected>, syntax_loc: Option<PatternLocation>): PResult<Pat> {
        let self = this;
        return self.parse_pat_with_range_pat(true, expected, syntax_loc);
    }
    parse_pat_no_top_guard_inner(expected: Option<Expected>, rc: RecoverComma, ra: RecoverColon, rt: CommaRecoveryMode, syntax_loc: Option<PatternLocation>): PResult<{pat: Pat, trailing_vert: boolean}> {
        let self = this;
        let first_pat = self.parse_pat_no_top_alt(expected, syntax_loc);
        if (!self.check(exp.Or) && self.token.kind !== token.OrOr) return Ok({pat: first_pat, trailing_vert: false});
        return err();
    }
    parse_pat_before_ty(expected: Option<Expected>, rc: RecoverComma, syntax_loc: PatternLocation): PResult<{pat: Box<Pat>, colon: boolean}> {
        let self = this;
        let { pat, trailing_vert } = self.parse_pat_no_top_guard_inner(expected, rc, RecoverColon.No, CommaRecoveryMode.LikelyTuple, Some(syntax_loc));
        let colon = self.eat(exp.Colon);
        return Ok({pat: Box.new(pat), colon});
    }
    parse_pat_with_range_pat(allow_range_pat: boolean, expected: Option<Expected>, syntax_loc: Option<PatternLocation>): PResult<Pat> {
        let self = this;
        let lo = self.token.span;
        let pat = self.eat_keyword(exp.Underscore) ? PatKind.Wild
            : self.eat_keyword(exp.Mut) ? self.parse_pat_ident_mut()
            : self.token.is_ident() ? self.parse_pat_ident(BindingMode.NONE, syntax_loc) : err();
        return Ok(self.mk_pat(Span.to(lo, self.prev_token.span), pat));
    }
    parse_pat_ident_mut(): PResult<PatKind> {
        let self = this;
        let pat = self.parse_pat_no_top_alt(Some(Expected.Identifier), None);
        if (!(pat instanceof Pat) || !("mode" in pat.kind) || pat.kind.mode !== BindingMode.NONE) return err();
        pat.kind.mode = BindingMode.MUT;
        return Ok(pat.kind);
    }
    parse_pat_ident(binding_annotation: BindingMode, syntax_loc: Option<PatternLocation>): PResult<PatKind> {
        let self = this;
        let ident = self.parse_ident_common(false);
        let sub = None;
        let pat = PatKind.Ident(binding_annotation, ident, sub);
        return Ok(pat);
    }
    mk_pat_ident(span: Span, ann: BindingMode, ident: Ident): Pat {
        let self = this;
        return self.mk_pat(span, PatKind.Ident(ann, ident, None));
    }
    mk_pat(span: Span, kind: PatKind): Pat {
        let self = this;
        return new Pat(DUMMY_NODE_ID, kind, span);
    }
}
