import { lookup as match, u16, str, Option } from "../../../src/token-compat";

export enum IntTy {
    Isize,
    I8,
    I16,
    I32,
    I64,
    I128,
}

export const IntTyImpl = {
    name_str(self: IntTy): str {
        return match(self, [
            IntTy.Isize, "isize",
            IntTy.I8, "i8",
            IntTy.I16, "i16",
            IntTy.I32, "i32",
            IntTy.I64, "i64",
            IntTy.I128, "i128",
        ]);
    },
    bit_width(self: IntTy): Option<number> {
        return match(self, [
            IntTy.Isize, null,
            IntTy.I8, 8,
            IntTy.I16, 16,
            IntTy.I32, 32,
            IntTy.I64, 64,
            IntTy.I128, 128,
        ]);
    },
    normalize(self: IntTy, target_width: u16): IntTy {
        return self === IntTy.Isize ? match(target_width, [
            16, IntTy.I16,
            32, IntTy.I32,
            64, IntTy.I64,
        ]) : self;
    },
    to_unsigned(self: IntTy): UintTy {
        return match(self, [
            IntTy.Isize, UintTy.Usize,
            IntTy.I8, UintTy.U8,
            IntTy.I16, UintTy.U16,
            IntTy.I32, UintTy.U32,
            IntTy.I64, UintTy.U64,
            IntTy.I128, UintTy.U128,
        ]);
    },
};

export enum UintTy {
    Usize,
    U8,
    U16,
    U32,
    U64,
    U128,
}

export const UintTyImpl = {
    name_str(self: UintTy): str {
        return match(self, [
            UintTy.Usize, "usize",
            UintTy.U8, "u8",
            UintTy.U16, "u16",
            UintTy.U32, "u32",
            UintTy.U64, "u64",
            UintTy.U128, "u128",
        ]);
    },
    bit_width(self: UintTy): Option<number> {
        return match(self, [
            UintTy.Usize, null,
            UintTy.U8, 8,
            UintTy.U16, 16,
            UintTy.U32, 32,
            UintTy.U64, 64,
            UintTy.U128, 128,
        ]);
    },
    normalize(self: UintTy, target_width: u16): UintTy {
        return self === UintTy.Usize ? match(target_width, [
            16, UintTy.U16,
            32, UintTy.U32,
            64, UintTy.U64,
        ]) : self;
    },
    to_signed(self: UintTy): IntTy {
        return match(self, [
            UintTy.Usize, IntTy.Isize,
            UintTy.U8, IntTy.I8,
            UintTy.U16, IntTy.I16,
            UintTy.U32, IntTy.I32,
            UintTy.U64, IntTy.I64,
            UintTy.U128, IntTy.I128,
        ]);
    },
};

export enum FloatTy {
    F16,
    F32,
    F64,
    F128,
}

export const FloatTyImpl = {
    name_str(self: FloatTy): str {
        return match(self, [
            FloatTy.F16, "f16",
            FloatTy.F32, "f32",
            FloatTy.F64, "f64",
            FloatTy.F128, "f128",
        ]);
    },
    bit_width(self: FloatTy): number {
        return match(self, [
            FloatTy.F16, 16,
            FloatTy.F32, 32,
            FloatTy.F64, 64,
            FloatTy.F128, 128,
        ]);
    },
};

export enum Mutability {
    Not,
    Mut,
}

export const MutabilityImpl = {
    invert(self: Mutability) {
        return match(self, [
            Mutability.Mut, Mutability.Not,
            Mutability.Not, Mutability.Mut,
        ]);
    },
    prefix_str(self: Mutability) {
        return match(self, [
            Mutability.Mut, "mut ",
            Mutability.Not, "",
        ]);
    },
    ref_prefix_str(self: Mutability) {
        return match(self, [
            Mutability.Not, "&",
            Mutability.Mut, "&mut ",
        ]);
    },
};
