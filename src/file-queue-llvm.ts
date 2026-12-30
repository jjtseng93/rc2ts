// VecDeque<String> uses a ring of owned slots. Reuse each slot's byte
// allocation across rotations. Rust's reader can overwrite its buffer as
// soon as push_back returns. Popping an unused value allocates nothing.
export function fileQueueLLVM(prefix:string,hasMemset=false){
  const fn='@"crate::'+prefix;
  return `
%io.queue = type { i64, i64, ptr, i64 }
%io.slot = type { %slice, i64 }

define internal i64 ${fn}queue_new"(i64 %hint) {
  %p = call ptr @io.alloc(i64 32)
  %huge = icmp ugt i64 %hint, 8192
  %bounded = select i1 %huge, i64 8192, i64 %hint
  %zero = icmp eq i64 %hint, 0
  %cap = select i1 %zero, i64 4, i64 %bounded
  %bytes = mul i64 %cap, 24
  %data = call ptr @io.alloc(i64 %bytes)
  call void @llvm.memset.p0.i64(ptr %data, i8 0, i64 %bytes, i1 false)
  %a = insertvalue %io.queue zeroinitializer, i64 %cap, 1
  %q = insertvalue %io.queue %a, ptr %data, 2
  store %io.queue %q, ptr %p
  %handle = ptrtoint ptr %p to i64
  ret i64 %handle
}

${hasMemset?"":"declare void @llvm.memset.p0.i64(ptr, i8, i64, i1 immarg)"}

define internal ptr @io.slot_at(ptr %p, i64 %index) {
  %q = load %io.queue, ptr %p
  %cap = extractvalue %io.queue %q, 1
  %data = extractvalue %io.queue %q, 2
  %head = extractvalue %io.queue %q, 3
  %sum = add i64 %head, %index
  %pos = urem i64 %sum, %cap
  %slot = getelementptr %io.slot, ptr %data, i64 %pos
  ret ptr %slot
}

define internal void @io.queue_grow(ptr %p, i64 %n) {
entry:
  %fits = icmp ult i64 %n, 192153584101141162
  br i1 %fits, label %allocate, label %oom
oom:
  call void @io.fail(%slice zeroinitializer, %slice { ptr @io.oom, i64 18 })
  unreachable
allocate:
  %next = shl i64 %n, 1
  %bytes = mul i64 %next, 24
  %buf = call ptr @io.alloc(i64 %bytes)
  %tail = getelementptr %io.slot, ptr %buf, i64 %n
  %more = mul i64 %n, 24
  call void @llvm.memset.p0.i64(ptr %tail, i8 0, i64 %more, i1 false)
  br label %copy
copy:
  %i = phi i64 [ 0, %allocate ], [ %inc, %copy ]
  %old = call ptr @io.slot_at(ptr %p, i64 %i)
  %value = load %io.slot, ptr %old
  %dest = getelementptr %io.slot, ptr %buf, i64 %i
  store %io.slot %value, ptr %dest
  %inc = add i64 %i, 1
  %done = icmp eq i64 %inc, %n
  br i1 %done, label %finish, label %copy
finish:
  %a = insertvalue %io.queue zeroinitializer, i64 %n, 0
  %b = insertvalue %io.queue %a, i64 %next, 1
  %c = insertvalue %io.queue %b, ptr %buf, 2
  store %io.queue %c, ptr %p
  ret void
}

define internal void ${fn}queue_push"(i64 %handle, %slice %s) {
entry:
  %p = inttoptr i64 %handle to ptr
  %q = load %io.queue, ptr %p
  %n = extractvalue %io.queue %q, 0
  %cap = extractvalue %io.queue %q, 1
  %full = icmp eq i64 %n, %cap
  br i1 %full, label %grow, label %check
grow:
  call void @io.queue_grow(ptr %p, i64 %n)
  br label %check
check:
  %slot = call ptr @io.slot_at(ptr %p, i64 %n)
  %stored = load %io.slot, ptr %slot
  %old = extractvalue %io.slot %stored, 0, 0
  %space = extractvalue %io.slot %stored, 1
  %len = extractvalue %slice %s, 1
  %small = icmp ult i64 %space, %len
  %first = icmp eq i64 %space, 0
  %need = or i1 %small, %first
  br i1 %need, label %reserve, label %append
reserve:
  %twice = shl i64 %space, 1
  %min = select i1 %first, i64 16, i64 %twice
  %large = icmp ugt i64 %len, %min
  %capacity = select i1 %large, i64 %len, i64 %min
  %buf = call ptr @io.alloc(i64 %capacity)
  %address = getelementptr %io.slot, ptr %slot, i32 0, i32 1
  store i64 %capacity, ptr %address
  br label %append
append:
  %bytes = phi ptr [ %buf, %reserve ], [ %old, %check ]
  call i64 @io.copy(ptr %bytes, i64 0, %slice %s)
  %text = call %slice @io.slice(ptr %bytes, i64 0, i64 %len)
  store %slice %text, ptr %slot
  %new = add i64 %n, 1
  store i64 %new, ptr %p
  ret void
}

define internal %slice ${fn}queue_get"(i64 %handle, i64 %index) {
  %p = inttoptr i64 %handle to ptr
  %n = load i64, ptr %p
  %valid = icmp ult i64 %index, %n
  br i1 %valid, label %get, label %bad
bad:
  call void @io.fail(%slice zeroinitializer, %slice { ptr @io.index, i64 44 })
  unreachable
get:
  %slot = call ptr @io.slot_at(ptr %p, i64 %index)
  %s = load %slice, ptr %slot
  ret %slice %s
}

define internal i64 ${fn}queue_pop"(i64 %handle, i1 %keep) {
  %p = inttoptr i64 %handle to ptr
  %q = load %io.queue, ptr %p
  %n = extractvalue %io.queue %q, 0
  %empty = icmp eq i64 %n, 0
  br i1 %empty, label %none, label %take
take:
  %slot = call ptr @io.slot_at(ptr %p, i64 0)
  %cap = extractvalue %io.queue %q, 1
  %head = extractvalue %io.queue %q, 3
  %next = add i64 %head, 1
  %pos = urem i64 %next, %cap
  %left = sub i64 %n, 1
  %a = insertvalue %io.queue %q, i64 %left, 0
  %b = insertvalue %io.queue %a, i64 %pos, 3
  store %io.queue %b, ptr %p
  br i1 %keep, label %save, label %none
save:
  %s = load %slice, ptr %slot
  %text = call %slice @io.owned(%slice %s)
  %result = call i64 ${fn}ok_text"(%slice %text)
  ret i64 %result
none:
  ret i64 0
}

@io.none = private constant [64 x i8] c"thread 'main' panicked: called Option::unwrap() on a None value\\0A"
define internal %slice ${fn}option_text"(i64 %handle) {
  %none = icmp eq i64 %handle, 0
  br i1 %none, label %invalid, label %read
invalid:
  call void @io.fail(%slice zeroinitializer, %slice { ptr @io.none, i64 64 })
  unreachable
read:
  %value = call %slice ${fn}text_value"(i64 %handle)
  ret %slice %value
}
`;
}
