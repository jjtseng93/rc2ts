// The program driver chooses the target. Do not use the host's stat
// layout for a cross-compiled program. Only the POSIX file kind is read.
export function filePathLLVM(prefix:string,os:string,arch:string){
  const fn='@"crate::'+prefix;
  const errno=os==="android"?"__errno":os==="darwin"?"__error":"__errno_location";
  const offset=os==="darwin"?4:arch==="x64"?24:16;
  const stat=os==="darwin"&&arch==="x64"?'@"stat$INODE64"':"@stat";
  return `
declare ptr @realpath(ptr, ptr)
declare i32 ${stat}(ptr, ptr)
define internal i1 ${fn}is_relative"(%slice %path) {
  %n = extractvalue %slice %path, 1
  %empty = icmp eq i64 %n, 0
  br i1 %empty, label %yes, label %check
yes:
  ret i1 true
check:
  %p = extractvalue %slice %path, 0
  %c = load i8, ptr %p
  %relative = icmp ne i8 %c, 47
  ret i1 %relative
}

define internal i64 ${fn}canonicalize"(%slice %path) {
  %arg = call i64 @io.c_path(%slice %path)
  %ok = call i1 ${fn}is_ok"(i64 %arg)
  br i1 %ok, label %resolve, label %invalid
invalid:
  ret i64 %arg
resolve:
  %raw = call i64 ${fn}value"(i64 %arg)
  %name = inttoptr i64 %raw to ptr
  %errno = call ptr @${errno}()
  %result = call ptr @realpath(ptr %name, ptr null)
  %code = load i32, ptr %errno
  call void @free(ptr %name)
  %exists = icmp ne ptr %result, null
  br i1 %exists, label %success, label %failure
failure:
  %err = call i64 @io.os_error(i32 %code)
  ret i64 %err
success:
  %n = call i64 @strlen(ptr %result)
  %s = call %slice @io.slice(ptr %result, i64 0, i64 %n)
  %copy = call %slice @io.owned(%slice %s)
  call void @free(ptr %result)
  %text = call i64 ${fn}ok_text"(%slice %copy)
  ret i64 %text
}

define internal i64 ${fn}metadata"(%slice %path) {
  %arg = call i64 @io.c_path(%slice %path)
  %ok = call i1 ${fn}is_ok"(i64 %arg)
  br i1 %ok, label %check, label %invalid
invalid:
  ret i64 %arg
check:
  %raw = call i64 ${fn}value"(i64 %arg)
  %name = inttoptr i64 %raw to ptr
  %errno = call ptr @${errno}()
  %info = alloca [256 x i8], align 16
  %status = call i32 ${stat}(ptr %name, ptr %info)
  %code = load i32, ptr %errno
  call void @free(ptr %name)
  %exists = icmp eq i32 %status, 0
  br i1 %exists, label %read, label %failure
failure:
  %err = call i64 @io.os_error(i32 %code)
  ret i64 %err
read:
  %slot = getelementptr i8, ptr %info, i64 ${offset}
  %mode = load i16, ptr %slot
  %bits = zext i16 %mode to i64
  %kind = and i64 %bits, 61440
  %out = call i64 ${fn}ok"(i64 %kind)
  ret i64 %out
}

define internal i1 ${fn}is_file"(%slice %path) {
  %meta = call i64 ${fn}metadata"(%slice %path)
  %ok = call i1 ${fn}is_ok"(i64 %meta)
  br i1 %ok, label %test, label %missing
missing:
  ret i1 false
test:
  %kind = call i64 ${fn}value"(i64 %meta)
  %regular = icmp eq i64 %kind, 32768
  ret i1 %regular
}
`;
}
