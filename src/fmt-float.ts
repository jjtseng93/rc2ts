// Minimal target-side f32/f64 formatter until the target sysroot supplies
// core::fmt. The C locale is the initial locale of the standalone executable.
// snprintf receives doubles on both supported 64-bit targets. For shortest
// output, test decimal prefixes against the original precision with strtof or
// strtod. Even the smallest binary64 subnormal has a terminating expansion:
// at most 53 bits of significand multiplied by 5^1074 fit in 768 digits.
export const floatRuntime=String.raw`declare i32 @snprintf(ptr, i64, ptr, ...)
declare i32 @atoi(ptr)
declare float @strtof(ptr, ptr)
declare double @strtod(ptr, ptr)
declare double @llvm.fabs.f64(double)
declare void @llvm.memmove.p0.p0.i64(ptr, ptr, i64, i1 immarg)
declare void @llvm.memset.p0.i64(ptr, i8, i64, i1 immarg)
@fmt.fixed = private constant [5 x i8] c"%.*f\00"
@fmt.exp = private constant [5 x i8] c"%.*e\00"
@fmt.candidate = private constant [8 x i8] c"%llue%d\00"
@fmt.unsigned = private constant [5 x i8] c"%llu\00"
@fmt.signed = private constant [3 x i8] c"%d\00"
@fmt.inf = private constant [3 x i8] c"inf"
@fmt.nan = private constant [3 x i8] c"NaN"

define internal i1 @fmt.matches(ptr %tmp, double %x, i1 %single, i64 %digits, i32 %scale) {
entry:
  %len = call i32 (ptr, i64, ptr, ...) @snprintf(ptr %tmp, i64 32, ptr @fmt.candidate, i64 %digits, i32 %scale)
  br i1 %single, label %narrow, label %wide
narrow:
  %parsed32 = call float @strtof(ptr %tmp, ptr null)
  %as64 = fpext float %parsed32 to double
  %ok32 = fcmp oeq double %as64, %x
  ret i1 %ok32
wide:
  %parsed64 = call double @strtod(ptr %tmp, ptr null)
  %ok64 = fcmp oeq double %parsed64, %x
  ret i1 %ok64
}

define internal i32 @fmt.exponent(ptr %buf, i32 %pos, i32 %power, i1 %upper) {
entry:
  %e = getelementptr i8, ptr %buf, i32 %pos
  %letter = select i1 %upper, i8 69, i8 101
  store i8 %letter, ptr %e
  %tail = getelementptr i8, ptr %e, i32 1
  %n = call i32 (ptr, i64, ptr, ...) @snprintf(ptr %tail, i64 8, ptr @fmt.signed, i32 %power)
  %end = add i32 %pos, %n
  %len = add i32 %end, 1
  ret i32 %len
}

define internal i32 @fmt.precise(ptr %buf, i64 %cap, double %x, i32 %precision, i32 %style) {
entry:
  %exp = icmp uge i32 %style, 2
  br i1 %exp, label %scientific, label %plain
plain:
  %count = call i32 (ptr, i64, ptr, ...) @snprintf(ptr %buf, i64 %cap, ptr @fmt.fixed, i32 %precision, double %x)
  ret i32 %count
scientific:
  %n = call i32 (ptr, i64, ptr, ...) @snprintf(ptr %buf, i64 %cap, ptr @fmt.exp, i32 %precision, double %x)
  %no_frac = icmp eq i32 %precision, 0
  %with_frac = add i32 %precision, 2
  %pos = select i1 %no_frac, i32 1, i32 %with_frac
  %offset = add i32 %pos, 1
  %tail = getelementptr i8, ptr %buf, i32 %offset
  %power = call i32 @atoi(ptr %tail)
  %upper = icmp eq i32 %style, 3
  %len = call i32 @fmt.exponent(ptr %buf, i32 %pos, i32 %power, i1 %upper)
  ret i32 %len
}

; Insert the decimal point into the shortest significand, or append an
; exponent without a leading plus or zero padding. Display always uses plain
; decimal notation. Debug has a minimum of one fractional digit in that mode.
define internal i32 @fmt.decimal(ptr %buf, i32 %count, i32 %power, i32 %style) {
entry:
  %debug = icmp eq i32 %style, 1
  %small = icmp slt i32 %power, -4
  %large = icmp sge i32 %power, 16
  %outside = or i1 %small, %large
  %auto = and i1 %debug, %outside
  %exp = icmp uge i32 %style, 2
  %scientific = or i1 %auto, %exp
  %offset = add i32 %power, 1
  %point = select i1 %scientific, i32 1, i32 %offset
  %first = icmp sle i32 %point, 0
  br i1 %first, label %prefix, label %positive
prefix:
  %skip = sub i32 2, %point
  %dst = getelementptr i8, ptr %buf, i32 %skip
  %bytes = zext i32 %count to i64
  call void @llvm.memmove.p0.p0.i64(ptr %dst, ptr %buf, i64 %bytes, i1 false)
  %zeros = zext i32 %skip to i64
  call void @llvm.memset.p0.i64(ptr %buf, i8 48, i64 %zeros, i1 false)
  %dot = getelementptr i8, ptr %buf, i32 1
  store i8 46, ptr %dot
  %padded = add i32 %skip, %count
  ret i32 %padded
positive:
  %p = getelementptr i8, ptr %buf, i32 %point
  %at_end = icmp uge i32 %point, %count
  br i1 %at_end, label %integer, label %fraction
integer:
  %end = getelementptr i8, ptr %buf, i32 %count
  %extra = sub i32 %point, %count
  %pad = zext i32 %extra to i64
  call void @llvm.memset.p0.i64(ptr %end, i8 48, i64 %pad, i1 false)
  %plain = xor i1 %scientific, true
  %trailing = and i1 %debug, %plain
  br i1 %trailing, label %debug_int, label %finish
debug_int:
  store i8 46, ptr %p
  %last = getelementptr i8, ptr %p, i32 1
  store i8 48, ptr %last
  %debug_len = add i32 %point, 2
  ret i32 %debug_len
fraction:
  %right = getelementptr i8, ptr %p, i32 1
  %after = sub i32 %count, %point
  %move = zext i32 %after to i64
  call void @llvm.memmove.p0.p0.i64(ptr %right, ptr %p, i64 %move, i1 false)
  store i8 46, ptr %p
  %size = add i32 %count, 1
  br label %finish
finish:
  %len = phi i32 [ %point, %integer ], [ %size, %fraction ]
  br i1 %scientific, label %exponent, label %done
exponent:
  %upper = icmp eq i32 %style, 3
  %full_len = call i32 @fmt.exponent(ptr %buf, i32 %len, i32 %power, i1 %upper)
  ret i32 %full_len
done:
  ret i32 %len
}

define internal i32 @fmt.shortest(ptr %buf, double %x, i1 %single, i32 %style) {
entry:
  %exact = alloca [784 x i8], align 16
  %precision = select i1 %single, i32 112, i32 767
  %size = call i32 (ptr, i64, ptr, ...) @snprintf(ptr %exact, i64 784, ptr @fmt.exp, i32 %precision, double %x)
  %power_pos = add i32 %precision, 3
  %power_ptr = getelementptr i8, ptr %exact, i32 %power_pos
  %power = call i32 @atoi(ptr %power_ptr)
  %p = getelementptr i8, ptr %exact, i64 1
  %first = load i8, ptr %exact
  store i8 %first, ptr %p
  br label %loop
loop:
  %i = phi i32 [ 0, %entry ], [ %next, %more ]
  %prefix = phi i64 [ 0, %entry ], [ %floor, %more ]
  %scale = sub i32 %power, %i
  %digit_ptr = getelementptr i8, ptr %p, i32 %i
  %digit = load i8, ptr %digit_ptr
  %d = sub i8 %digit, 48
  %digit64 = zext i8 %d to i64
  %shift = mul i64 %prefix, 10
  %floor = add i64 %shift, %digit64
  %ceil = add i64 %floor, 1
  %lookahead = getelementptr i8, ptr %digit_ptr, i32 1
  %following = load i8, ptr %lookahead
  %up = icmp uge i8 %following, 53
  %nearest = select i1 %up, i64 %ceil, i64 %floor
  %matches = call i1 @fmt.matches(ptr %buf, double %x, i1 %single, i64 %nearest, i32 %scale)
  br i1 %matches, label %found, label %other
other:
  ; At a power of two the two rounding boundaries may be asymmetric.
  %neighbor = select i1 %up, i64 %floor, i64 %ceil
  %also = call i1 @fmt.matches(ptr %buf, double %x, i1 %single, i64 %neighbor, i32 %scale)
  br i1 %also, label %found, label %more
more:
  %next = add i32 %i, 1
  %valid = icmp ult i32 %next, 17
  br i1 %valid, label %loop, label %invalid
invalid:
  call void @exit(i32 101)
  unreachable
found:
  %significand = phi i64 [ %nearest, %loop ], [ %neighbor, %other ]
  %len = call i32 (ptr, i64, ptr, ...) @snprintf(ptr %buf, i64 32, ptr @fmt.unsigned, i64 %significand)
  %last = sub i32 %len, 1
  %carry = icmp ugt i32 %last, %i
  %digits = select i1 %carry, i32 1, i32 %len
  %exponent = add i32 %scale, %last
  %count = call i32 @fmt.decimal(ptr %buf, i32 %digits, i32 %exponent, i32 %style)
  ret i32 %count
}

define internal %slice @fmt.float(ptr %buf, i64 %cap, double %input, i1 %single, i32 %precision, i32 %style) {
entry:
  %x = call double @llvm.fabs.f64(double %input)
  %is_nan = fcmp uno double %x, %x
  br i1 %is_nan, label %nan, label %check_inf
nan:
  ret %slice { ptr @fmt.nan, i64 3 }
check_inf:
  %is_inf = fcmp oeq double %x, 0x7FF0000000000000
  br i1 %is_inf, label %inf, label %choose
inf:
  ret %slice { ptr @fmt.inf, i64 3 }
choose:
  %explicit = icmp sge i32 %precision, 0
  br i1 %explicit, label %precise, label %shortest
precise:
  %p = call i32 @fmt.precise(ptr %buf, i64 %cap, double %x, i32 %precision, i32 %style)
  br label %finish
shortest:
  %q = call i32 @fmt.shortest(ptr %buf, double %x, i1 %single, i32 %style)
  br label %finish
finish:
  %n = phi i32 [ %p, %precise ], [ %q, %shortest ]
  %length = zext i32 %n to i64
  %fits = icmp ult i64 %length, %cap
  br i1 %fits, label %ok, label %invalid
invalid:
  call void @exit(i32 101)
  unreachable
ok:
  %tmp = insertvalue %slice poison, ptr %buf, 0
  %result = insertvalue %slice %tmp, i64 %length, 1
  ret %slice %result
}`;
