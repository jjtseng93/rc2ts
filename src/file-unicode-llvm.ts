const encoder=new TextEncoder();

// Build only when the target uses str::to_lowercase. The compiler and the
// emitted TS agree on Unicode data, even on hosts where the RegExp Unicode
// properties and String.toLowerCase are from different Unicode versions.
function context(c:string){
  // Final_Sigma before c depends on the next non-ignorable scalar. Putting
  // a cased letter after c distinguishes an ignorable c from a word break.
  if(("AΣ"+c+"A").toLowerCase().charCodeAt(1)===0x3c2)return 0;
  return ("AΣ"+c).toLowerCase().charCodeAt(1)===0x3c2?2:1;
}

// UTF-8, first byte in the low bits. A changed mapping has no embedded NUL.
function packed(bytes:Uint8Array){
  let n=0;
  for(let i=bytes.length-1;i>=0;i--)n=n*256+bytes[i];
  return n;
}

let cached="";
function tables(){
  if(cached)return cached;
  const keys:number[]=[],values:number[]=[],ascii:number[]=[];
  let last=-1;
  for(let cp=0;cp<=0x10ffff;cp++){
    if(cp>=0xd800&&cp<=0xdfff)continue;
    const c=String.fromCodePoint(cp);
    const kind=context(c);
    if(cp<128){ascii.push(kind); continue;}
    const lower=c.toLowerCase();
    let entry=kind;
    if(lower!==c){
      const bytes=TextEncoder.prototype.encode.call(encoder,lower);
      if(kind!==1||bytes.length>4||bytes.length>2*(cp<0x800?2:cp<0x10000?3:4)||values.length>=2045)
        throw Error("unsupported lowercase mapping at U+"+cp.toString(16));
      entry=values.length+3;
      values.push(packed(bytes));
    }
    if(entry!==last){
      keys.push(cp*2048+entry);
      last=entry;
    }
  }
  cached=`
@lc.ascii = private constant [128 x i8] [i8 ${ascii.join(", i8 ")}]
@lc.keys = private constant [${keys.length} x i32] [i32 ${keys.join(", i32 ")}]
@lc.values = private constant [${values.length} x i32] [i32 ${values.join(", i32 ")}]
@lc.count = private constant i32 ${keys.length}
`;
  return cached;
}

// Each key starts a run. Low eleven bits are 0 (uncased), 1 (cased),
// 2 (case-ignorable), or 3 + index into the changed cased mappings.
const runtime=`
define internal i32 @lc.key(i32 %cp) {
entry:
  %ascii = icmp ult i32 %cp, 128
  br i1 %ascii, label %small, label %init
small:
  %p = getelementptr i8, ptr @lc.ascii, i32 %cp
  %byte = load i8, ptr %p
  %class = zext i8 %byte to i32
  ret i32 %class
init:
  %count = load i32, ptr @lc.count
  br label %search
search:
  %lo = phi i32 [ 0, %init ], [ %left, %test ]
  %hi = phi i32 [ %count, %init ], [ %right, %test ]
  %gap = sub i32 %hi, %lo
  %done = icmp eq i32 %gap, 1
  br i1 %done, label %finish, label %test
test:
  %sum = add i32 %lo, %hi
  %mid = lshr i32 %sum, 1
  %addr = getelementptr i32, ptr @lc.keys, i32 %mid
  %item = load i32, ptr %addr
  %start = lshr i32 %item, 11
  %after = icmp ugt i32 %start, %cp
  %left = select i1 %after, i32 %lo, i32 %mid
  %right = select i1 %after, i32 %mid, i32 %hi
  br label %search
finish:
  %slot = getelementptr i32, ptr @lc.keys, i32 %lo
  %row = load i32, ptr %slot
  %key = and i32 %row, 2047
  ret i32 %key
}

; A preceding cased character was observed. Skip Case_Ignorable and test
; the first following scalar, using the original input rather than output.
define internal i1 @lc.final(ptr %base, i64 %n, i64 %start) {
entry:
  br label %loop
loop:
  %i = phi i64 [ %start, %entry ], [ %next, %read ]
  %end = icmp eq i64 %i, %n
  br i1 %end, label %eof, label %read
read:
  %step = call %io.step @io.decode(ptr %base, i64 %n, i64 %i)
  %cp = extractvalue %io.step %step, 0
  %next = extractvalue %io.step %step, 1
  %key = call i32 @lc.key(i32 %cp)
  %ignore = icmp eq i32 %key, 2
  br i1 %ignore, label %loop, label %check
check:
  %uncased = icmp eq i32 %key, 0
  ret i1 %uncased
eof:
  ret i1 true
}

; The byte loop is endian-independent and handles multi-scalar mappings
; such as U+0130 to U+0069 U+0307 without a second allocation.
define internal i64 @lc.emit(ptr %dest, i32 %mapping) {
entry:
  br label %write
write:
  %i = phi i64 [ 0, %entry ], [ %next, %write ]
  %rest = phi i32 [ %mapping, %entry ], [ %tail, %write ]
  %byte = trunc i32 %rest to i8
  %p = getelementptr i8, ptr %dest, i64 %i
  store i8 %byte, ptr %p
  %next = add i64 %i, 1
  %tail = lshr i32 %rest, 8
  %done = icmp eq i32 %tail, 0
  br i1 %done, label %end, label %write
end:
  ret i64 %next
}
`;

export function fileUnicodeLLVM(prefix:string):string {
  return tables()+runtime+`
define internal %slice @"crate::${prefix}lowercase"(%slice %s) {
entry:
  %base = extractvalue %slice %s, 0
  %n = extractvalue %slice %s, 1
  %empty = icmp eq i64 %n, 0
  br i1 %empty, label %identity, label %init
identity:
  ret %slice %s
init:
  %capacity = shl i64 %n, 1
  %out = call ptr @io.alloc(i64 %capacity)
  br label %loop
loop:
  %i = phi i64 [ 0, %init ], [ %next, %advance ]
  %j = phi i64 [ 0, %init ], [ %size, %advance ]
  %prev = phi i1 [ false, %init ], [ %cased, %advance ]
  %src = getelementptr i8, ptr %base, i64 %i
  %dest = getelementptr i8, ptr %out, i64 %j
  %a = load i8, ptr %src
  %small = icmp ult i8 %a, 128
  br i1 %small, label %ascii, label %decode
ascii:
  %offset = sub i8 %a, 65
  %upper = icmp ult i8 %offset, 26
  %lower = or i8 %a, 32
  %b = select i1 %upper, i8 %lower, i8 %a
  store i8 %b, ptr %dest
  %idx = zext i8 %a to i32
  %kind = call i32 @lc.key(i32 %idx)
  %inc = add i64 %i, 1
  br label %advance
decode:
  %step = call %io.step @io.decode(ptr %base, i64 %n, i64 %i)
  %cp = extractvalue %io.step %step, 0
  %end = extractvalue %io.step %step, 1
  %key = call i32 @lc.key(i32 %cp)
  %changed = icmp uge i32 %key, 3
  br i1 %changed, label %map, label %copy
copy:
  %len = sub i64 %end, %i
  call ptr @memcpy(ptr %dest, ptr %src, i64 %len)
  br label %advance
map:
  %index = sub i32 %key, 3
  %p = getelementptr i32, ptr @lc.values, i32 %index
  %normal = load i32, ptr %p
  %sigma = icmp eq i32 %cp, 931
  %check = and i1 %sigma, %prev
  br i1 %check, label %context, label %emit
context:
  %final = call i1 @lc.final(ptr %base, i64 %n, i64 %end)
  %form = select i1 %final, i32 ${packed(TextEncoder.prototype.encode.call(encoder,"ς"))}, i32 %normal
  br label %emit
emit:
  %mapping = phi i32 [ %normal, %map ], [ %form, %context ]
  %written = call i64 @lc.emit(ptr %dest, i32 %mapping)
  br label %advance
advance:
  %next = phi i64 [ %inc, %ascii ], [ %end, %copy ], [ %end, %emit ]
  %width = phi i64 [ 1, %ascii ], [ %len, %copy ], [ %written, %emit ]
  %class = phi i32 [ %kind, %ascii ], [ %key, %copy ], [ %key, %emit ]
  %ignore = icmp eq i32 %class, 2
  %letter = icmp ne i32 %class, 0
  %cased = select i1 %ignore, i1 %prev, i1 %letter
  %size = add i64 %j, %width
  %done = icmp eq i64 %next, %n
  br i1 %done, label %finish, label %loop
finish:
  %result = call %slice @io.slice(ptr %out, i64 0, i64 %size)
  ret %slice %result
}
`;
}
