// Result's scalar slot is a full 64-bit word. Preserve the double's bits
// across ? and unwrap, including negative zero and subnormal values.
export function fileFloatLLVM(prefix:string,parse:boolean,declared:boolean){
  const fn='@"crate::'+prefix;
  const values=`
define internal i64 ${fn}ok_f64"(double %value) {
  %bits = bitcast double %value to i64
  %result = call i64 ${fn}ok"(i64 %bits)
  ret i64 %result
}
define internal double ${fn}f64_value"(i64 %result) {
  %bits = call i64 ${fn}value"(i64 %result)
  %value = bitcast i64 %bits to double
  ret double %value
}
define internal double ${fn}expect_f64"(i64 %result, %slice %message) {
  call void @io.expect(i64 %result, %slice %message)
  %value = call double ${fn}f64_value"(i64 %result)
  ret double %value
}
`;
  if(!parse)return values;
  // strtod in the C locale accepts whitespace, hexadecimal numbers and
  // NaN payloads in addition to Rust syntax. Limit the alphabet first,
  // then require a complete conversion. Under/overflow are valid results.
  return values+`
${declared?"":"declare double @strtod(ptr, ptr)"}
declare i64 @strspn(ptr, ptr)
@io.float_alphabet = private constant [28 x i8] c".0123456789+-eEfFiInNaAtTyY\\00"
@io.float_empty = private constant [36 x i8] c"cannot parse float from empty string"
@io.float_invalid = private constant [21 x i8] c"invalid float literal"

define internal i64 ${fn}parse_f64"(%slice %s) {
  %end = alloca ptr
  %len = extractvalue %slice %s, 1
  %missing = icmp eq i64 %len, 0
  br i1 %missing, label %empty, label %check
empty:
  %a = call i64 ${fn}new_result"(i8 2, i64 -1, %slice { ptr @io.float_empty, i64 36 })
  ret i64 %a
invalid:
  %b = call i64 ${fn}new_result"(i8 2, i64 -2, %slice { ptr @io.float_invalid, i64 21 })
  ret i64 %b
check:
  %cap = call i64 @io.add(i64 %len, i64 1)
  %copy = call ptr @io.alloc(i64 %cap)
  call i64 @io.copy(ptr %copy, i64 0, %slice %s)
  %stop = getelementptr i8, ptr %copy, i64 %len
  store i8 0, ptr %stop
  %n = call i64 @strspn(ptr %copy, ptr @io.float_alphabet)
  %valid = icmp eq i64 %n, %len
  br i1 %valid, label %parse, label %invalid
parse:
  %x = call double @strtod(ptr %copy, ptr %end)
  %next = load ptr, ptr %end
  %full = icmp eq ptr %next, %stop
  br i1 %full, label %success, label %invalid
success:
  %result = call i64 ${fn}ok_f64"(double %x)
  ret i64 %result
}
`;
}
