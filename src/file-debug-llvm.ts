// Use the same exact integer range as the host's $parseSize. Reject bad
// digits and overflow before multiplying so wrapping cannot hide an error.
export function parseSizeLLVM(prefix:string){
  const fn='@"crate::'+prefix;
  return `
@io.parse_empty = private constant [38 x i8] c"cannot parse integer from empty string"
@io.parse_invalid = private constant [29 x i8] c"invalid digit found in string"
@io.parse_overflow = private constant [38 x i8] c"number too large to fit in target type"
define internal i64 ${fn}parse_size"(%slice %s) {
  %base = extractvalue %slice %s, 0
  %n = extractvalue %slice %s, 1
  %none = icmp eq i64 %n, 0
  br i1 %none, label %empty, label %sign
empty:
  %a = call i64 ${fn}err"(%slice { ptr @io.parse_empty, i64 38 })
  ret i64 %a
invalid:
  %b = call i64 ${fn}err"(%slice { ptr @io.parse_invalid, i64 29 })
  ret i64 %b
overflow:
  %c = call i64 ${fn}err"(%slice { ptr @io.parse_overflow, i64 38 })
  ret i64 %c
sign:
  %lead = load i8, ptr %base
  %plus = icmp eq i8 %lead, 43
  %start = zext i1 %plus to i64
  %missing = icmp eq i64 %start, %n
  br i1 %missing, label %invalid, label %loop
loop:
  %i = phi i64 [ %start, %sign ], [ %next, %advance ]
  %value = phi i64 [ 0, %sign ], [ %sum, %advance ]
  %p = getelementptr i8, ptr %base, i64 %i
  %byte = load i8, ptr %p
  %digit = sub i8 %byte, 48
  %valid = icmp ult i8 %digit, 10
  br i1 %valid, label %add, label %invalid
add:
  %times = mul i64 %value, 10
  %d = zext i8 %digit to i64
  %sum = add i64 %times, %d
  %fits = icmp ule i64 %sum, 9007199254740991
  br i1 %fits, label %advance, label %overflow
advance:
  %next = add i64 %i, 1
  %done = icmp eq i64 %next, %n
  br i1 %done, label %success, label %loop
success:
  %result = call i64 ${fn}ok"(i64 %sum)
  ret i64 %result
}
`;
}

// Endpoints alternate between runs of literal and escaped scalars. The
// upper bound of a scalar has odd parity exactly when it needs escaping.
let escapes="";
function escapeTable(){
  if(escapes)return escapes;
  const points:number[]=[];
  let state=false;
  const re=/[\p{C}\p{Z}\p{Grapheme_Extend}]/u;
  for(let cp=0;cp<=0x10ffff;cp++){
    const escape=cp!==32&&re.test(String.fromCodePoint(cp));
    if(escape!==state){points.push(cp);state=escape;}
  }
  escapes=`
@io.escapes = private constant [${points.length} x i32] [i32 ${points.join(", i32 ")}]
define internal i1 @io.escape(i32 %cp) {
entry:
  %ascii = icmp ult i32 %cp, 128
  br i1 %ascii, label %simple, label %loop
simple:
  %offset = sub i32 %cp, 32
  %special = icmp uge i32 %offset, 95
  ret i1 %special
loop:
  %lo = phi i32 [ 0, %entry ], [ %l, %lookup ]
  %hi = phi i32 [ ${points.length}, %entry ], [ %h, %lookup ]
  %done = icmp eq i32 %lo, %hi
  br i1 %done, label %exit, label %lookup
lookup:
  %sum = add i32 %lo, %hi
  %mid = lshr i32 %sum, 1
  %at = getelementptr i32, ptr @io.escapes, i32 %mid
  %edge = load i32, ptr %at
  %less = icmp ult i32 %cp, %edge
  %next = add i32 %mid, 1
  %l = select i1 %less, i32 %lo, i32 %next
  %h = select i1 %less, i32 %mid, i32 %hi
  br label %loop
exit:
  %odd = trunc i32 %lo to i1
  ret i1 %odd
}
`;
  return escapes;
}

export function debugLLVM(prefix:string){
  const fn='@"crate::'+prefix;
  return escapeTable()+`
@io.escape_fmt = private constant [7 x i8] c"\\5Cu{%x}\\00"
@io.debug_sep = private constant [2 x i8] c", "
define internal %slice ${fn}quoted"(%slice %s) {
entry:
  %base = extractvalue %slice %s, 0
  %n = extractvalue %slice %s, 1
  %fits = icmp ult i64 %n, 922337203685477580
  br i1 %fits, label %allocate, label %oom
oom:
  call void @io.fail(%slice zeroinitializer, %slice { ptr @io.oom, i64 18 })
  unreachable
allocate:
  %max = mul i64 %n, 10
  %capacity = add i64 %max, 3
  %buf = call ptr @io.alloc(i64 %capacity)
  store i8 34, ptr %buf
  br label %loop
loop:
  %i = phi i64 [ 0, %allocate ], [ %next, %advance ]
  %at = phi i64 [ 1, %allocate ], [ %end, %advance ]
  %p = getelementptr i8, ptr %buf, i64 %at
  %done = icmp eq i64 %i, %n
  br i1 %done, label %finish, label %decode
decode:
  %step = call %io.step @io.decode(ptr %base, i64 %n, i64 %i)
  %cp = extractvalue %io.step %step, 0
  %next = extractvalue %io.step %step, 1
  switch i32 %cp, label %check [
    i32 0, label %short
    i32 9, label %short
    i32 10, label %short
    i32 13, label %short
    i32 34, label %short
    i32 92, label %short
  ]
short:
  %byte = trunc i32 %cp to i8
  %zero = icmp eq i32 %cp, 0
  %tab = icmp eq i32 %cp, 9
  %lf = icmp eq i32 %cp, 10
  %cr = icmp eq i32 %cp, 13
  %a = select i1 %zero, i8 48, i8 %byte
  %b = select i1 %tab, i8 116, i8 %a
  %c = select i1 %lf, i8 110, i8 %b
  %suffix = select i1 %cr, i8 114, i8 %c
  store i8 92, ptr %p
  %tail = getelementptr i8, ptr %p, i64 1
  store i8 %suffix, ptr %tail
  %two = add i64 %at, 2
  br label %advance
check:
  %special = call i1 @io.escape(i32 %cp)
  br i1 %special, label %escape, label %copy
escape:
  %len = call i32 (ptr, i64, ptr, ...) @snprintf(ptr %p, i64 11, ptr @io.escape_fmt, i32 %cp)
  %width = zext i32 %len to i64
  %escaped = add i64 %at, %width
  br label %advance
copy:
  %part = call %slice @io.slice(ptr %base, i64 %i, i64 %next)
  %copied = call i64 @io.copy(ptr %buf, i64 %at, %slice %part)
  br label %advance
advance:
  %end = phi i64 [ %two, %short ], [ %escaped, %escape ], [ %copied, %copy ]
  br label %loop
finish:
  store i8 34, ptr %p
  %size = add i64 %at, 1
  %out = call %slice @io.slice(ptr %buf, i64 0, i64 %size)
  ret %slice %out
}

@io.signed = private constant [5 x i8] c"%lld\\00"
@io.unsigned = private constant [5 x i8] c"%llu\\00"
define internal %slice ${fn}vec_debug"(i64 %v, i32 %kind) {
entry:
  %parts = call i64 ${fn}vec_new"()
  %n = call i64 ${fn}vec_len"(i64 %v)
  %strings = icmp eq i32 %kind, 0
  %signed = icmp eq i32 %kind, 1
  %fmt = select i1 %signed, ptr @io.signed, ptr @io.unsigned
  br label %loop
loop:
  %i = phi i64 [ 0, %entry ], [ %next, %append ]
  %done = icmp eq i64 %i, %n
  br i1 %done, label %finish, label %item
item:
  %s = call %slice ${fn}vec_get"(i64 %v, i64 %i)
  br i1 %strings, label %quote, label %number
quote:
  %quoted = call %slice ${fn}quoted"(%slice %s)
  br label %append
number:
  %bits = extractvalue %slice %s, 1
  %low = trunc i64 %bits to i32
  %ext = sext i32 %low to i64
  %value = select i1 %signed, i64 %ext, i64 %bits
  %text = call ptr @io.alloc(i64 21)
  %width = call i32 (ptr, i64, ptr, ...) @snprintf(ptr %text, i64 21, ptr %fmt, i64 %value)
  %digits = zext i32 %width to i64
  %numeric = call %slice @io.slice(ptr %text, i64 0, i64 %digits)
  br label %append
append:
  %q = phi %slice [ %quoted, %quote ], [ %numeric, %number ]
  call void ${fn}vec_push"(i64 %parts, %slice %q)
  %next = add i64 %i, 1
  br label %loop
finish:
  %inside = call %slice ${fn}vec_join"(i64 %parts, %slice { ptr @io.debug_sep, i64 2 })
  %len = extractvalue %slice %inside, 1
  %size = call i64 @io.add(i64 %len, i64 2)
  %buf = call ptr @io.alloc(i64 %size)
  store i8 91, ptr %buf
  %pos = call i64 @io.copy(ptr %buf, i64 1, %slice %inside)
  %p = getelementptr i8, ptr %buf, i64 %pos
  store i8 93, ptr %p
  %out = call %slice @io.slice(ptr %buf, i64 0, i64 %size)
  ret %slice %out
}
`;
}
