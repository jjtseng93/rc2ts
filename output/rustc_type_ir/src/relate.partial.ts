import { Ty, TypeRelation, FnSig, iter, Contravariant, Invariant, VarianceDiagInfo, ExpectedFound } from "../../../src/generic-types";

export function relate_args_invariantly(relation: TypeRelation, a_arg: Ty[], b_arg: Ty[]) {
    return relation.cx().mk_args_from_iter(iter.zip(a_arg, b_arg).map(([a, b]) => {
        return relation.relate_with_variance(Invariant, VarianceDiagInfo.default(), a, b);
    }));
}

export function relate_args_with_variances(relation: TypeRelation, variances: number[], a_args: Ty[], b_args: Ty[]) {
    let cx = relation.cx();
    let args = iter.zip(a_args, b_args).map(([a, b], i) => {
        let variance = variances.at(i)!;
        return relation.relate_with_variance(variance, VarianceDiagInfo.None, a, b);
    });
    return cx.mk_args_from_iter(args);
}

export function relate(relation: TypeRelation, a: FnSig, b: FnSig) {
    let cx = relation.cx();
    if (a.c_variadic() !== b.c_variadic()) {
        throw TypeError("VariadicMismatch " + ExpectedFound.new(a.c_variadic(), b.c_variadic()));
    }
    if (a.safety() !== b.safety()) {
        throw TypeError("SafetyMismatch " + ExpectedFound.new(a.safety(), b.safety()));
    }
    if (a.abi() !== b.abi()) {
        throw TypeError("AbiMismatch " + ExpectedFound.new(a.abi(), b.abi()));
    }
    if (a.splatted() !== b.splatted()) {
        throw TypeError("SplatMismatch " + ExpectedFound.new(a.splatted(), b.splatted()));
    }
    let a_inputs = a.inputs();
    let b_inputs = b.inputs();
    if (a_inputs.length !== b_inputs.length) throw TypeError("E0061 ArgCount");
    let inputs_and_output = iter.zip(a_inputs, b_inputs)
        .map(([a, b]) => [[a, b], false] as [[Ty, Ty], boolean])
        .concat([[[a.output(), b.output()], true]])
        .map(([[a, b], is_output]) => {
            if (is_output) {
                return relation.relate(a, b);
            } else {
                return relation.relate_with_variance(Contravariant, VarianceDiagInfo.default(), a, b);
            }
        });
    return new FnSig(cx.mk_type_list_from_iter(inputs_and_output), a.fn_sig_kind);
}

export function structurally_relate_tys(relation: TypeRelation, a: Ty, b: Ty): Ty {
    let cx = relation.cx();
    if (a.is_ty_var() || b.is_ty_var()) throw Error("var types encountered in structurally_relate_tys");
    if (a === b) return a;
    let a_def=a.identText,b_def=b.identText,a_args=a.args,b_args=b.args;
    if (a_def === b_def && !a.is_array()) {
        if (!a_args.length && !b_args.length) return a;
        return relation.relate_ty_args(a, b, a_def, a_args, b_args, args => {
            return Ty.new_adt(cx, a_def, args);
        });
    }
    if (a.is_array() && b.is_array()) {
        let [a_t, sz_a] = a_args, [b_t, sz_b] = b_args;
        let t = relation.relate(a_t, b_t);
        let sz = relation.relate(sz_a, sz_b);
        return Ty.new_array_with_const_len(cx, t, sz);
    }
    throw TypeError(ExpectedFound.new(a, b));
}
