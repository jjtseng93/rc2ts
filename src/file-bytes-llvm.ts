// Binary slices have the same pointer/length layout as &str. They never
// enter a UTF-8 decoder and may be split at any byte, including 0xff.
export function fileBytesLLVM(prefix:string,features:Set<string>,literals:string[]){
  const fn='@"crate::'+prefix;
  let code="";
  for(let i=0;i<literals.length;i++){
    const literal=String(literals[i]),bytes:string[]=[];
    for(let k=0;k<literal.length;k++)bytes.push("i8 "+literal.charCodeAt(k));
    const key="@io.bytes."+i;
    code+=key+" = private constant ["+literal.length+" x i8] ["+bytes.join(", ")+"]\n";
    code+='define internal %slice '+fn+'bytes_'+i+'"() { ret %slice { ptr '+key+', i64 '+literal.length+' } }\n';
  }
  if(features.has("vec_bytes"))code+=`
; Generic numeric vectors store scalar slots. Pack them only when first
; passed as bytes. Raw file buffers already have the compact layout.
define internal %slice ${fn}vec_bytes"(i64 %handle) {
entry:
  %n = call i64 ${fn}vec_len"(i64 %handle)
  %buf = call ptr @io.alloc(i64 %n)
  br label %loop
loop:
  %i = phi i64 [ 0, %entry ], [ %next, %copy ]
  %done = icmp eq i64 %i, %n
  br i1 %done, label %end, label %copy
copy:
  %slot = call %slice ${fn}vec_get"(i64 %handle, i64 %i)
  %bits = extractvalue %slice %slot, 1
  %byte = trunc i64 %bits to i8
  %target = getelementptr i8, ptr %buf, i64 %i
  store i8 %byte, ptr %target
  %next = add i64 %i, 1
  br label %loop
end:
  %s = call %slice @io.slice(ptr %buf, i64 0, i64 %n)
  ret %slice %s
}
`;
  if(features.has("byte_slice")||features.has("byte_from"))code+=`
define internal %slice ${fn}byte_slice"(%slice %s, i64 %start, i64 %end) {
  %n = extractvalue %slice %s, 1
  %ordered = icmp ule i64 %start, %end
  %inside = icmp ule i64 %end, %n
  %ok = and i1 %ordered, %inside
  br i1 %ok, label %valid, label %invalid
valid:
  %data = extractvalue %slice %s, 0
  %view = call %slice @io.slice(ptr %data, i64 %start, i64 %end)
  ret %slice %view
invalid:
  call void @io.fail(%slice zeroinitializer, %slice { ptr @io.index, i64 44 })
  unreachable
}
define internal %slice ${fn}byte_from"(%slice %s, i64 %start) {
  %n = extractvalue %slice %s, 1
  %result = call %slice ${fn}byte_slice"(%slice %s, i64 %start, i64 %n)
  ret %slice %result
}
`;
  if(features.has("byte_get"))code+=`
define internal i64 ${fn}byte_get"(%slice %s, i64 %i) {
  %len = extractvalue %slice %s, 1
  %valid = icmp ult i64 %i, %len
  br i1 %valid, label %read, label %invalid
invalid:
  call void @io.fail(%slice zeroinitializer, %slice { ptr @io.index, i64 44 })
  unreachable
read:
  %data = extractvalue %slice %s, 0
  %slot = getelementptr i8, ptr %data, i64 %i
  %byte = load i8, ptr %slot
  %value = zext i8 %byte to i64
  ret i64 %value
}
`;
  if(features.has("chunk"))code+=`
@io.empty_chunk = private constant [28 x i8] c"chunk size must be non-zero\\0A"
define internal i64 ${fn}width"(i64 %n) {
  %zero = icmp eq i64 %n, 0
  br i1 %zero, label %invalid, label %ok
invalid:
  call void @io.fail(%slice { ptr @io.panic, i64 24 }, %slice { ptr @io.empty_chunk, i64 28 })
  unreachable
ok:
  ret i64 %n
}
define internal %slice ${fn}chunk"(%slice %s, i64 %start, i64 %width) {
  %data = extractvalue %slice %s, 0
  %n = extractvalue %slice %s, 1
  %left = sub i64 %n, %start
  %partial = icmp ult i64 %left, %width
  %count = select i1 %partial, i64 %left, i64 %width
  %end = add i64 %start, %count
  %part = call %slice @io.slice(ptr %data, i64 %start, i64 %end)
  ret %slice %part
}
`;
  if(features.has("in_range"))code+=`
define internal i1 ${fn}in_range"(i64 %low, i64 %high, i64 %value, i1 %inclusive) {
  %lo = icmp ule i64 %low, %value
  %lt = icmp ult i64 %value, %high
  %le = icmp ule i64 %value, %high
  %hi = select i1 %inclusive, i1 %le, i1 %lt
  %inside = and i1 %lo, %hi
  ret i1 %inside
}
`;
  for(const op of ["min","max"]){
    if(!features.has(op+"_size"))continue;
    code+=`
define internal i64 ${fn}${op}_size"(i64 %left, i64 %right) {
  %keep = icmp ${op==="min"?"ult":"ugt"} i64 %left, %right
  %result = select i1 %keep, i64 %left, i64 %right
  ret i64 %result
}
`;
  }
  if(features.has("write_hex"))code+=`
@io.hex_lower = private constant [16 x i8] c"0123456789abcdef"
@io.hex_upper = private constant [16 x i8] c"0123456789ABCDEF"
; Width is checked by the shared format parser. Emit digits backwards
; into stack storage. The append copies them before the function returns.
define internal void ${fn}write_hex"(i64 %out, i64 %value, i64 %width, i1 %upper) {
entry:
  %digits = select i1 %upper, ptr @io.hex_upper, ptr @io.hex_lower
  %buf = alloca [64 x i8], align 8
  br label %next
next:
  %n = phi i64 [ %value, %entry ], [ %rest, %next ]
  %end = phi i64 [ 64, %entry ], [ %start, %next ]
  %start = sub i64 %end, 1
  %i = and i64 %n, 15
  %src = getelementptr i8, ptr %digits, i64 %i
  %digit = load i8, ptr %src
  %dest = getelementptr i8, ptr %buf, i64 %start
  store i8 %digit, ptr %dest
  %rest = lshr i64 %n, 4
  %more = icmp ne i64 %rest, 0
  %size = sub i64 64, %start
  %pad = icmp ult i64 %size, %width
  %again = or i1 %more, %pad
  br i1 %again, label %next, label %done
done:
  %text = call %slice @io.slice(ptr %buf, i64 %start, i64 64)
  call void ${fn}buffer_add"(i64 %out, %slice %text)
  ret void
}
`;
  return code;
}
