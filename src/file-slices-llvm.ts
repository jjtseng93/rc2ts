// A fresh args().nth(index).ok_or(message) distinguishes a missing
// argument from an empty string before attempting to index the vector.
export function requiredArgLLVM(prefix:string) {
  const fn='@"crate::'+prefix;
  return `
define internal i64 ${fn}arg_required"(i64 %v, i64 %index, %slice %message) {
  %n = call i64 ${fn}vec_len"(i64 %v)
  %present = icmp ult i64 %index, %n
  br i1 %present, label %read, label %missing
read:
  %arg = call %slice ${fn}vec_get"(i64 %v, i64 %index)
  %result = call i64 ${fn}ok_text"(%slice %arg)
  ret i64 %result
missing:
  %error = call i64 ${fn}err"(%slice %message)
  ret i64 %error
}
`;
}
// The vector stores borrowed string slices. A subslice shares the slots,
// but has no spare capacity, so growing it cannot overwrite its neighbour.
export function fileSlicesLLVM(prefix:string) {
  const fn='@"crate::'+prefix;
  return `
define internal i64 ${fn}args"() {
entry:
  %n = call i64 ${fn}argc"()
  %v = call i64 ${fn}vec_new"()
  br label %loop
loop:
  %i = phi i64 [ 0, %entry ], [ %next, %read ]
  %done = icmp eq i64 %i, %n
  br i1 %done, label %end, label %read
read:
  %s = call %slice ${fn}arg"(i64 %i)
  call void ${fn}vec_push"(i64 %v, %slice %s)
  %next = add i64 %i, 1
  br label %loop
end:
  ret i64 %v
}

define internal i64 ${fn}vec_slice"(i64 %handle, i64 %lo, i64 %hi) {
  %len = call i64 ${fn}vec_len"(i64 %handle)
  %ordered = icmp ule i64 %lo, %hi
  %inside = icmp ule i64 %hi, %len
  %valid = and i1 %ordered, %inside
  br i1 %valid, label %view, label %invalid
invalid:
  call void @io.fail(%slice zeroinitializer, %slice { ptr @io.index, i64 44 })
  unreachable
view:
  %v = inttoptr i64 %handle to ptr
  %data = getelementptr %io.vec, ptr %v, i32 0, i32 2
  %base = load ptr, ptr %data
  %p = getelementptr %slice, ptr %base, i64 %lo
  %n = sub i64 %hi, %lo
  %a = insertvalue %io.vec poison, i64 %n, 0
  %b = insertvalue %io.vec %a, i64 %n, 1
  %c = insertvalue %io.vec %b, ptr %p, 2
  %new = call i64 ${fn}vec_new"()
  %result = inttoptr i64 %new to ptr
  store %io.vec %c, ptr %result
  ret i64 %new
}

define internal i64 ${fn}vec_from"(i64 %v, i64 %lo) {
  %len = call i64 ${fn}vec_len"(i64 %v)
  %r = call i64 ${fn}vec_slice"(i64 %v, i64 %lo, i64 %len)
  ret i64 %r
}

define internal i64 ${fn}vec_skip"(i64 %v, i64 %lo) {
  %len = call i64 ${fn}vec_len"(i64 %v)
  %past = icmp ugt i64 %lo, %len
  %at = select i1 %past, i64 %len, i64 %lo
  %r = call i64 ${fn}vec_slice"(i64 %v, i64 %at, i64 %len)
  ret i64 %r
}

; Avoid quadratic string concatenation. Check all sizes before copying.
define internal i64 @io.add(i64 %a, i64 %b) {
  %sum = add i64 %a, %b
  %overflow = icmp ult i64 %sum, %a
  br i1 %overflow, label %oom, label %ok
oom:
  call void @io.fail(%slice zeroinitializer, %slice { ptr @io.oom, i64 18 })
  unreachable
ok:
  ret i64 %sum
}

define internal i64 @io.copy(ptr %dest, i64 %at, %slice %s) {
  %src = extractvalue %slice %s, 0
  %n = extractvalue %slice %s, 1
  %p = getelementptr i8, ptr %dest, i64 %at
  call ptr @memcpy(ptr %p, ptr %src, i64 %n)
  %next = add i64 %at, %n
  ret i64 %next
}

define internal %slice @io.owned(%slice %s) {
  %n = extractvalue %slice %s, 1
  %buf = call ptr @io.alloc(i64 %n)
  call i64 @io.copy(ptr %buf, i64 0, %slice %s)
  %text = call %slice @io.slice(ptr %buf, i64 0, i64 %n)
  ret %slice %text
}

define internal i64 ${fn}append_text"(i64 %v, %slice %s) {
  %text = call %slice @io.owned(%slice %s)
  call void ${fn}vec_push"(i64 %v, %slice %text)
  ret i64 %v
}

define internal i1 ${fn}equal"(%slice %left, %slice %right) {
  %n = extractvalue %slice %left, 1
  %m = extractvalue %slice %right, 1
  %same = icmp eq i64 %n, %m
  br i1 %same, label %compare, label %no
no:
  ret i1 false
compare:
  %p = extractvalue %slice %left, 0
  %q = extractvalue %slice %right, 0
  %r = call i32 @memcmp(ptr %p, ptr %q, i64 %n)
  %ok = icmp eq i32 %r, 0
  ret i1 %ok
}

define internal %slice ${fn}vec_join"(i64 %v, %slice %separator) {
entry:
  %len = call i64 ${fn}vec_len"(i64 %v)
  %width = extractvalue %slice %separator, 1
  br label %measure
measure:
  %i = phi i64 [ 0, %entry ], [ %step, %count ]
  %size = phi i64 [ 0, %entry ], [ %sum, %count ]
  %done = icmp eq i64 %i, %len
  br i1 %done, label %reserve, label %count
count:
  %s = call %slice ${fn}vec_get"(i64 %v, i64 %i)
  %n = extractvalue %slice %s, 1
  %first = icmp eq i64 %i, 0
  %pad = select i1 %first, i64 0, i64 %width
  %added = call i64 @io.add(i64 %size, i64 %n)
  %sum = call i64 @io.add(i64 %added, i64 %pad)
  %step = add i64 %i, 1
  br label %measure
reserve:
  %buf = call ptr @io.alloc(i64 %size)
  br label %write
write:
  %j = phi i64 [ 0, %reserve ], [ %next, %append ]
  %at = phi i64 [ 0, %reserve ], [ %end, %append ]
  %finish = icmp eq i64 %j, %len
  br i1 %finish, label %return, label %check
check:
  %start = icmp eq i64 %j, 0
  br i1 %start, label %append, label %separate
separate:
  %after = call i64 @io.copy(ptr %buf, i64 %at, %slice %separator)
  br label %append
append:
  %pos = phi i64 [ %at, %check ], [ %after, %separate ]
  %item = call %slice ${fn}vec_get"(i64 %v, i64 %j)
  %end = call i64 @io.copy(ptr %buf, i64 %pos, %slice %item)
  %next = add i64 %j, 1
  br label %write
return:
  %out = call %slice @io.slice(ptr %buf, i64 0, i64 %size)
  ret %slice %out
}
`;
}

// Scalar vectors reuse the allocation, bounds checks and slicing of
// Vec<String>. The unused pointer stays null. Only the integer slot is read.
export function scalarVectorsLLVM(prefix:string,features:Set<string>){
  const fn='@"crate::'+prefix;
  let definitions="";
  if(features.has("vec_swap"))definitions+=`
define internal void ${fn}vec_swap"(i64 %v, i64 %i, i64 %j) {
  %a = call ptr @io.vec_slot(i64 %v, i64 %i)
  %b = call ptr @io.vec_slot(i64 %v, i64 %j)
  %left = load %slice, ptr %a
  %right = load %slice, ptr %b
  store %slice %right, ptr %a
  store %slice %left, ptr %b
  ret void
}
`;
  if(features.has("vec_clone"))definitions+=`
define internal i64 ${fn}vec_clone"(i64 %handle) {
entry:
  %new = call i64 ${fn}vec_new"()
  %n = call i64 ${fn}vec_len"(i64 %handle)
  %empty = icmp eq i64 %n, 0
  br i1 %empty, label %done, label %copy
copy:
  %src = call ptr @io.vec_slot(i64 %handle, i64 0)
  %bytes = shl i64 %n, 4
  %buf = call ptr @io.alloc(i64 %bytes)
  call ptr @memcpy(ptr %buf, ptr %src, i64 %bytes)
  %a = insertvalue %io.vec poison, i64 %n, 0
  %b = insertvalue %io.vec %a, i64 %n, 1
  %c = insertvalue %io.vec %b, ptr %buf, 2
  %dest = inttoptr i64 %new to ptr
  store %io.vec %c, ptr %dest
  br label %done
done:
  ret i64 %new
}
`;
  for(const key of ["i32","u32","bool","usize"]){
    const ty=key==="usize"?"i64":key==="bool"?"i1":"i32";
    if(features.has("append_"+key))definitions+=`
define internal i64 ${fn}append_${key}"(i64 %v, ${ty} %value) {
  ${ty==="i64"?"":"%bits = zext "+ty+" %value to i64"}
  %s = insertvalue %slice zeroinitializer, i64 ${ty==="i64"?"%value":"%bits"}, 1
  call void ${fn}vec_push"(i64 %v, %slice %s)
  ret i64 %v
}
`;
    if(features.has("get_"+key))definitions+=`
define internal ${ty} ${fn}get_${key}"(i64 %v, i64 %index) {
  %s = call %slice ${fn}vec_get"(i64 %v, i64 %index)
  %bits = extractvalue %slice %s, 1
  ${ty==="i64"?"ret i64 %bits":"%value = trunc i64 %bits to "+ty+"\n  ret "+ty+" %value"}
}
`;
  }
  return definitions;
}
