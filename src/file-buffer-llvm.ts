// Mutable strings use reusable byte storage. Growing geometrically keeps
// total arena use linear in the largest capacity, even for long lines.
export function fileBufferLLVM(prefix:string){
  const fn='@"crate::'+prefix;
  return `
%io.buffer = type { ptr, i64, i64 }

define internal void ${fn}buffer_add"(i64 %handle, %slice %s) {
entry:
  %p = inttoptr i64 %handle to ptr
  %old = load %io.buffer, ptr %p
  %ptr = extractvalue %io.buffer %old, 0
  %at = extractvalue %io.buffer %old, 1
  %cap = extractvalue %io.buffer %old, 2
  %len = extractvalue %slice %s, 1
  %total = call i64 @io.add(i64 %at, i64 %len)
  %need = icmp ugt i64 %total, %cap
  br i1 %need, label %grow, label %append
grow:
  %more = shl i64 %cap, 1
  %large = icmp ugt i64 %total, %more
  %size = select i1 %large, i64 %total, i64 %more
  %fresh = call ptr @io.alloc(i64 %size)
  call ptr @memcpy(ptr %fresh, ptr %ptr, i64 %at)
  br label %append
append:
  %base = phi ptr [ %ptr, %entry ], [ %fresh, %grow ]
  %capacity = phi i64 [ %cap, %entry ], [ %size, %grow ]
  call i64 @io.copy(ptr %base, i64 %at, %slice %s)
  %a = insertvalue %io.buffer poison, ptr %base, 0
  %b = insertvalue %io.buffer %a, i64 %total, 1
  %c = insertvalue %io.buffer %b, i64 %capacity, 2
  store %io.buffer %c, ptr %p
  ret void
}

define internal i64 ${fn}buffer"(%slice %s) {
  %p = call ptr @io.alloc(i64 56)
  %small = getelementptr %io.buffer, ptr %p, i64 1
  %a = insertvalue %io.buffer zeroinitializer, ptr %small, 0
  %b = insertvalue %io.buffer %a, i64 32, 2
  store %io.buffer %b, ptr %p
  %handle = ptrtoint ptr %p to i64
  call void ${fn}buffer_add"(i64 %handle, %slice %s)
  ret i64 %handle
}

define internal %slice ${fn}buffer_text"(i64 %handle) {
  %p = inttoptr i64 %handle to ptr
  %s = load %slice, ptr %p
  ret %slice %s
}

define internal void ${fn}buffer_clear"(i64 %handle) {
  %p = inttoptr i64 %handle to ptr
  %len = getelementptr %io.buffer, ptr %p, i32 0, i32 1
  store i64 0, ptr %len
  ret void
}

@io.decimal = private constant [5 x i8] c"%llu\\00"
define internal %slice ${fn}format_number"(%slice %before, i64 %value, %slice %after) {
  %storage = alloca [24 x i8], align 8
  %digits = call i32 (ptr, i64, ptr, ...) @snprintf(ptr %storage, i64 24, ptr @io.decimal, i64 %value)
  %n = zext i32 %digits to i64
  %s = call %slice @io.slice(ptr %storage, i64 0, i64 %n)
  %out = call i64 ${fn}buffer"(%slice %before)
  call void ${fn}buffer_add"(i64 %out, %slice %s)
  call void ${fn}buffer_add"(i64 %out, %slice %after)
  %text = call %slice ${fn}buffer_text"(i64 %out)
  ret %slice %text
}
`;
}

// read_line keeps the terminator. Its returned size is the number of bytes
// newly appended, not the resulting size of the caller's String.
export function readLineLLVM(prefix:string){
  const fn='@"crate::'+prefix;
  return `
define internal i64 ${fn}read_line"(i64 %input, i64 %buffer) {
  %reader = inttoptr i64 %input to ptr
  %slot = getelementptr %io.reader, ptr %reader, i32 0, i32 4
  %address = ptrtoint ptr %slot to i64
  %result = call i64 @io.next(i64 %input, i1 false, i1 false)
  %eof = icmp eq i64 %result, 0
  br i1 %eof, label %end, label %check
end:
  store %io.result zeroinitializer, ptr %slot
  ret i64 %address
check:
  %ok = call i1 ${fn}is_ok"(i64 %result)
  br i1 %ok, label %append, label %fail
fail:
  ret i64 %result
append:
  %s = call %slice ${fn}text_value"(i64 %result)
  call void ${fn}buffer_add"(i64 %buffer, %slice %s)
  %len = extractvalue %slice %s, 1
  %ret = insertvalue %io.result zeroinitializer, i64 %len, 1
  store %io.result %ret, ptr %slot
  ret i64 %address
}
`;
}
