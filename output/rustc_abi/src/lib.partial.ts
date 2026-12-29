import { Integer, match, match_range, Size, str, i8, i16, i32, i64, i128, u128, Ok, Err } from "../../../src/abi-integer";

const { I8, I16, I32, I64, I128 } = Integer;
export const IntegerImpl = {
    int_ty_str(self: Integer): str {
        return match(self, [
            I8, "i8",
            I16, "i16",
            I32, "i32",
            I64, "i64",
            I128, "i128",
        ]);
    },
    uint_ty_str(self: Integer): str {
        return match(self, [
            I8, "u8",
            I16, "u16",
            I32, "u32",
            I64, "u64",
            I128, "u128",
        ]);
    },
    size(self: Integer): Size {
        return match(self, [
            I8, Size.from_bytes(1),
            I16, Size.from_bytes(2),
            I32, Size.from_bytes(4),
            I64, Size.from_bytes(8),
            I128, Size.from_bytes(16),
        ]);
    },
    signed_max(self: Integer): i128 {
        return match(self, [
            I8, i8.MAX as i128,
            I16, i16.MAX as i128,
            I32, i32.MAX as i128,
            I64, i64.MAX as i128,
            I128, i128.MAX,
        ]);
    },
    signed_min(self: Integer): i128 {
        return match(self, [
            I8, i8.MIN as i128,
            I16, i16.MIN as i128,
            I32, i32.MIN as i128,
            I64, i64.MIN as i128,
            I128, i128.MIN,
        ]);
    },
    fit_signed(x: i128): Integer {
        return match_range(x, [
            -0x0000_0000_0000_0080n, 0x0000_0000_0000_007fn, I8,
            -0x0000_0000_0000_8000n, 0x0000_0000_0000_7fffn, I16,
            -0x0000_0000_8000_0000n, 0x0000_0000_7fff_ffffn, I32,
            -0x8000_0000_0000_0000n, 0x7fff_ffff_ffff_ffffn, I64,
        ], I128);
    },
    fit_unsigned(x: u128): Integer {
        return match_range(x, [
            0n, 0x0000_0000_0000_00ffn, I8,
            0n, 0x0000_0000_0000_ffffn, I16,
            0n, 0x0000_0000_ffff_ffffn, I32,
            0n, 0xffff_ffff_ffff_ffffn, I64,
        ], I128);
    },
    from_size(size:{bits():bigint}){
        let n=size.bits();
        return (
            n===8n? Ok(Integer.I8) :
            n===16n? Ok(Integer.I16) :
            n===32n? Ok(Integer.I32) :
            n===64n? Ok(Integer.I64) :
            n===128n? Ok(Integer.I128) :
            Err(`rust does not support integers with ${size.bits()} bits`));
    },
};
