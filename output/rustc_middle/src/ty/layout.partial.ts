import { LayoutQuery, abi, cmp, ReprOptions, Signedness, Integer } from "../../../../src/layout";

export function discr_range_of_repr(tcx: LayoutQuery, repr: ReprOptions, min_negative: bigint, max_positive: bigint): [Integer, Signedness] {
    let unsigned_fit = abi.Integer.fit_unsigned(cmp.max(BigInt.asUintN(128, min_negative), max_positive));
    let signed_fit = Math.max(
        abi.Integer.fit_signed(min_negative),
        abi.Integer.fit_signed(BigInt.asIntN(128, max_positive)),
    );
    if (repr.int) {
        let ity = repr.int;
        let discr = abi.Integer.from_attr(tcx, ity);
        let fit = ity.signedness() === Signedness.Signed ? signed_fit : unsigned_fit;
        if (discr < fit) throw RangeError("Integer::discr_range_of_repr");
        return [discr, ity.signedness()];
    }
    let at_least = repr.c ? tcx.data_layout().c_enum_min_size : Integer.I8;
    if (unsigned_fit <= signed_fit) {
        return [Math.max(unsigned_fit, at_least), Signedness.Unsigned];
    } else {
        return [Math.max(signed_fit, at_least), Signedness.Signed];
    }
}
