import { TokenKind as token, TokenKindValue as TokenKind } from "../../../rustc_ast/src/token.partial";
import { FnRetTy, Generics, Ty, TyKind } from "../../../rustc_ast/src/ast.partial";
import { Parser as Base } from "./generics.partial";
import { PathStyle } from "./path.partial";
import { Trailing } from "./mod.partial";
import { PResult, Box, Span, Ok, Option, None, Some, exp, err, parseElement, DUMMY_NODE_ID } from "../../../../src/parser";

export enum AllowPlus {
    Yes,
    No,
}

export enum RecoverQPath {
    Yes,
    No,
}

export enum RecoverQuestionMark {
    Yes,
    No,
}

export enum RecoverReturnSign {
    Yes,
    OnlyFatArrow,
    No,
}

export function can_recover(self: RecoverReturnSign, tok: TokenKind): boolean {
    if (self === RecoverReturnSign.Yes) return tok === token.FatArrow || tok === token.Colon;
    if (self === RecoverReturnSign.OnlyFatArrow) return tok === token.FatArrow;
    return false;
}

export enum AllowCVariadic {
    Yes,
    No,
}

export class Parser extends Base {
    public parse_ty(): PResult<Box<Ty>> {
        let self = this;
        return self.parse_ty_common(AllowPlus.Yes, AllowCVariadic.No, RecoverQPath.Yes, RecoverReturnSign.Yes, None, RecoverQuestionMark.Yes);
    }

    public parse_ty_with_generics_recovery(ty_params: Generics): PResult<Box<Ty>> {
        let self = this;
        return self.parse_ty_common(AllowPlus.Yes, AllowCVariadic.No, RecoverQPath.Yes, RecoverReturnSign.Yes, Some(ty_params), RecoverQuestionMark.Yes);
    }

    public parse_ty_for_param(): PResult<Box<Ty>> {
        let self = this;
        let ty = self.parse_ty_common(AllowPlus.Yes, AllowCVariadic.Yes, RecoverQPath.Yes, RecoverReturnSign.Yes, None, RecoverQuestionMark.Yes);
        return Ok(ty);
    }

    public parse_ty_no_plus(): PResult<Box<Ty>> {
        let self = this;
        return self.parse_ty_common(AllowPlus.No, AllowCVariadic.No, RecoverQPath.Yes, RecoverReturnSign.Yes, None, RecoverQuestionMark.Yes);
    }

    public parse_as_cast_ty(): PResult<Box<Ty>> {
        let self = this;
        return self.parse_ty_common(AllowPlus.No, AllowCVariadic.No, RecoverQPath.Yes, RecoverReturnSign.Yes, None, RecoverQuestionMark.No);
    }

    public parse_ty_no_question_mark_recover(): PResult<Box<Ty>> {
        let self = this;
        return self.parse_ty_common(AllowPlus.Yes, AllowCVariadic.No, RecoverQPath.Yes, RecoverReturnSign.Yes, None, RecoverQuestionMark.No);
    }

    public parse_ty_for_where_clause(): PResult<Box<Ty>> {
        let self = this;
        return self.parse_ty_common(AllowPlus.Yes, AllowCVariadic.No, RecoverQPath.Yes, RecoverReturnSign.OnlyFatArrow, None, RecoverQuestionMark.Yes);
    }

    public parse_ret_ty(allow_plus: AllowPlus, recover_qpath: RecoverQPath, recover_return_sign: RecoverReturnSign): PResult<FnRetTy> {
        let self = this;
        let ate_arrow = self.eat(exp.RArrow) ? true
            : can_recover(recover_return_sign, self.token.kind) ? err() : false;
        return (ate_arrow ? FnRetTy.Ty(self.parse_ty_common(allow_plus, AllowCVariadic.No, recover_qpath, recover_return_sign, None, RecoverQuestionMark.Yes))
            : FnRetTy.Default(Span.shrink_to_hi(self.prev_token.span)));
    }

    parse_ty_common(allow_plus: AllowPlus, allow_c_variadic: AllowCVariadic, recover_qpath: RecoverQPath, recover_return_sign: RecoverReturnSign, ty_generics: Option<Generics>, recover_question_mark: RecoverQuestionMark): PResult<Box<Ty>> {
        let self = this;
        let lo = self.token.span;
        let kind = self.check(exp.OpenParen) ? self.parse_paren_start_ty(lo, allow_plus)
            : self.eat(exp.Bang) ? TyKind.Never
            : self.eat_keyword(exp.Underscore) ? TyKind.Infer
            : self.check_path() ? self.parse_path_start_ty(lo, allow_plus, ty_generics)
            : err();
        let span = Span.to(lo, self.prev_token.span);
        let ty = self.mk_ty(span, kind);
        return Ok(ty);
    }

    parse_paren_start_ty(lo: Span, allow_plus: AllowPlus): PResult<TyKind> {
        let self = this;
        let [ts, trailing_comma] = self.parse_paren_comma_seq(parseElement("Ty"));
        if (!Array.isArray(ts)) throw Error("types");
        if (ts.length === 1 && trailing_comma === Trailing.No) {
            let ty = ts[0];
            return Ok(TyKind.Paren(ty));
        } else {
            return Ok(TyKind.Tup(ts));
        }
    }

    parse_path_start_ty(lo: Span, allow_plus: AllowPlus, ty_generics: Option<Generics>): PResult<TyKind> {
        let self = this;
        let path = self.parse_path_inner(PathStyle.Type, ty_generics);
        return Ok(TyKind.Path(None, path));
    }

    public mk_ty(span: Span, kind: TyKind): Box<Ty> {
        return Box.new<Ty>({ kind, span, id: DUMMY_NODE_ID });
    }

}
