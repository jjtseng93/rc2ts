// Target-side values for fileLLVM's 64-bit ABI. Handles point to stable
// arena allocations. Slices borrow bytes from argv, literals or the arena.
export function fileValuesLLVM(prefix:string):string {
  const fn='@"crate::'+prefix;
  return `
declare ptr @getenv(ptr)

; Length, capacity, contiguous %slice slots. Growth moves only the slots.
%io.vec = type { i64, i64, ptr }

define internal i64 ${fn}vec_new"() {
  %v = call ptr @io.alloc(i64 24)
  store %io.vec zeroinitializer, ptr %v
  %handle = ptrtoint ptr %v to i64
  ret i64 %handle
}

define internal void ${fn}vec_push"(i64 %handle, %slice %value) {
entry:
  %v = inttoptr i64 %handle to ptr
  %n = load i64, ptr %v
  %capacity = getelementptr %io.vec, ptr %v, i32 0, i32 1
  %data = getelementptr %io.vec, ptr %v, i32 0, i32 2
  %cap = load i64, ptr %capacity
  %full = icmp eq i64 %n, %cap
  br i1 %full, label %grow, label %append
grow:
  ; A doubled capacity of 2^59 would require 2^63 bytes.
  %fits = icmp ult i64 %cap, 288230376151711744
  br i1 %fits, label %reserve, label %oom
oom:
  call void @io.fail(%slice zeroinitializer, %slice { ptr @io.oom, i64 18 })
  unreachable
reserve:
  %empty = icmp eq i64 %n, 0
  %twice = shl i64 %cap, 1
  %next = select i1 %empty, i64 4, i64 %twice
  %bytes = shl i64 %next, 4
  %buf = call ptr @io.alloc(i64 %bytes)
  br i1 %empty, label %save, label %copy
copy:
  %old = load ptr, ptr %data
  %used = shl i64 %n, 4
  call ptr @memcpy(ptr %buf, ptr %old, i64 %used)
  br label %save
save:
  store ptr %buf, ptr %data
  store i64 %next, ptr %capacity
  br label %append
append:
  %base = load ptr, ptr %data
  %slot = getelementptr %slice, ptr %base, i64 %n
  store %slice %value, ptr %slot
  %len = add i64 %n, 1
  store i64 %len, ptr %v
  ret void
}

define internal i64 ${fn}vec_len"(i64 %handle) {
  %v = inttoptr i64 %handle to ptr
  %n = load i64, ptr %v
  ret i64 %n
}

define internal ptr @io.vec_slot(i64 %handle, i64 %index) {
  %n = call i64 ${fn}vec_len"(i64 %handle)
  %exists = icmp ult i64 %index, %n
  br i1 %exists, label %read, label %missing
missing:
  call void @io.fail(%slice zeroinitializer, %slice { ptr @io.index, i64 44 })
  unreachable
read:
  %v = inttoptr i64 %handle to ptr
  %data = getelementptr %io.vec, ptr %v, i32 0, i32 2
  %base = load ptr, ptr %data
  %slot = getelementptr %slice, ptr %base, i64 %index
  ret ptr %slot
}

define internal %slice ${fn}vec_get"(i64 %handle, i64 %index) {
  %slot = call ptr @io.vec_slot(i64 %handle, i64 %index)
  %s = load %slice, ptr %slot
  ret %slice %s
}

; env::var accepts an empty value. Do not let getenv truncate a key
; at NUL or match a prefix of an environment value after '='.
define internal i1 ${fn}env_is_ok"(%slice %key) {
  %p = extractvalue %slice %key, 0
  %n = extractvalue %slice %key, 1
  %empty = icmp eq i64 %n, 0
  br i1 %empty, label %no, label %check
check:
  %nul = call ptr @memchr(ptr %p, i32 0, i64 %n)
  %eq = call ptr @memchr(ptr %p, i32 61, i64 %n)
  %a = icmp eq ptr %nul, null
  %b = icmp eq ptr %eq, null
  %clean = and i1 %a, %b
  %valid = call i1 @io.valid(ptr %p, i64 %n)
  %ok = and i1 %clean, %valid
  br i1 %ok, label %lookup, label %no
lookup:
  %size = add i64 %n, 1
  %name = call ptr @io.alloc(i64 %size)
  call ptr @memcpy(ptr %name, ptr %p, i64 %n)
  %end = getelementptr i8, ptr %name, i64 %n
  store i8 0, ptr %end
  %value = call ptr @getenv(ptr %name)
  %found = icmp ne ptr %value, null
  br i1 %found, label %decode, label %no
decode:
  %len = call i64 @strlen(ptr %value)
  %utf8 = call i1 @io.valid(ptr %value, i64 %len)
  ret i1 %utf8
no:
  ret i1 false
}

define internal void ${fn}exit"(i32 %code) noreturn {
  call void ${fn}cleanup"()
  call void @exit(i32 %code)
  unreachable
}

; Tag 0 = Ok(record or unit), 1 = Ok(text), 2 = Err(text).
%io.result = type { i8, i64, %slice }
@io.bad_result = private constant [45 x i8] c"thread 'main' panicked: wrong Result variant\\0A"

define internal i64 ${fn}new_result"(i8 %tag, i64 %value, %slice %text) {
  %p = call ptr @io.alloc(i64 32)
  %a = insertvalue %io.result poison, i8 %tag, 0
  %b = insertvalue %io.result %a, i64 %value, 1
  %r = insertvalue %io.result %b, %slice %text, 2
  store %io.result %r, ptr %p
  %handle = ptrtoint ptr %p to i64
  ret i64 %handle
}

define internal i64 ${fn}ok"(i64 %payload) {
  %r = call i64 ${fn}new_result"(i8 0, i64 %payload, %slice zeroinitializer)
  ret i64 %r
}

define internal i64 ${fn}ok_text"(%slice %payload) {
  %r = call i64 ${fn}new_result"(i8 1, i64 0, %slice %payload)
  ret i64 %r
}

define internal i64 ${fn}err"(%slice %message) {
  %r = call i64 ${fn}new_result"(i8 2, i64 0, %slice %message)
  ret i64 %r
}

define internal i1 ${fn}is_ok"(i64 %handle) {
  %p = inttoptr i64 %handle to ptr
  %tag = load i8, ptr %p
  %ok = icmp ult i8 %tag, 2
  ret i1 %ok
}

define internal %io.result ${fn}checked_result"(i64 %handle, i8 %expected) {
  %p = inttoptr i64 %handle to ptr
  %tag = load i8, ptr %p
  %match = icmp eq i8 %tag, %expected
  br i1 %match, label %read, label %wrong
wrong:
  call void @io.fail(%slice zeroinitializer, %slice { ptr @io.bad_result, i64 45 })
  unreachable
read:
  %r = load %io.result, ptr %p
  ret %io.result %r
}

define internal i64 ${fn}value"(i64 %handle) {
  %r = call %io.result ${fn}checked_result"(i64 %handle, i8 0)
  %payload = extractvalue %io.result %r, 1
  ret i64 %payload
}

define internal %slice ${fn}text_value"(i64 %handle) {
  %r = call %io.result ${fn}checked_result"(i64 %handle, i8 1)
  %payload = extractvalue %io.result %r, 2
  ret %slice %payload
}

define internal %slice ${fn}error"(i64 %handle) {
  %r = call %io.result ${fn}checked_result"(i64 %handle, i8 2)
  %payload = extractvalue %io.result %r, 2
  ret %slice %payload
}
`;
}

// A user struct crosses function boundaries as a stable handle. Let LLVM
// lay out the fields for this target and derive the allocation size from
// that type. The private ABI uses no user-supplied names or byte offsets.
export function fileRecordsLLVM(prefix:string,records:Map<string,string[]>){
  let out="";
  for(const [key,types] of records){
    if(typeof key!=="string"||!Array.isArray(types))throw TypeError("invalid record layout");
    const fn='@"crate::'+prefix+key;
    const fields:string[]=[],params:string[]=[];
    for(const ty of types){
      const llvm=ty==="&str"?"%slice":ty==="bool"?"i1":ty==="usize"?"i64":ty==="f64"?"double":"i32";
      params.push(llvm+" %v"+fields.length);
      fields.push(llvm);
    }
    const layout="%io."+key;
    out+=layout+" = type { "+fields.join(", ")+" }\n";
    out+="define internal i64 "+fn+'"('+params.join(", ")+") {\n"+
      "  %size = ptrtoint ptr getelementptr ("+layout+", ptr null, i32 1) to i64\n"+
      "  %p = call ptr @io.alloc(i64 %size)\n";
    for(let i=0;i<fields.length;i++){
      out+="  %ptr"+i+" = getelementptr "+layout+", ptr %p, i32 0, i32 "+i+"\n"+
        "  store "+fields[i]+" %v"+i+", ptr %ptr"+i+"\n";
    }
    out+="  %handle = ptrtoint ptr %p to i64\n  ret i64 %handle\n}\n";
    for(let i=0;i<fields.length;i++){
      out+="define internal "+fields[i]+" "+fn+"_"+i+'"(i64 %handle) {\n'+
        "  %p = inttoptr i64 %handle to ptr\n"+
        "  %slot = getelementptr "+layout+", ptr %p, i32 0, i32 "+i+"\n"+
        "  %value = load "+fields[i]+", ptr %slot\n  ret "+fields[i]+" %value\n}\n";
      out+="define internal void "+fn+"_"+i+'_set"(i64 %handle, '+fields[i]+" %value) {\n"+
        "  %p = inttoptr i64 %handle to ptr\n"+
        "  %slot = getelementptr "+layout+", ptr %p, i32 0, i32 "+i+"\n"+
        "  store "+fields[i]+" %value, ptr %slot\n  ret void\n}\n";
    }
  }
  return out;
}
