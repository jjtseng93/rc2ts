// Temporary target-side formatting ABI. These LLVM functions run in the
// emitted program and take their inputs from the generated SSA instructions.
// The returned slice borrows a scratch buffer until the next formatting call.
export function digits(ty:string,radix:number,upper:boolean){
  const name="@fmt.digits."+ty+"."+radix+(upper?".upper":"");
  const letter=upper?55:87;
  const ir=`define internal %slice ${name}(ptr %buf, ${ty} %input) {
entry:
  %end = getelementptr i8, ptr %buf, i64 128
  br label %loop
loop:
  %n = phi ${ty} [ %input, %entry ], [ %q, %loop ]
  %p = phi ptr [ %end, %entry ], [ %start, %loop ]
  %len = phi i64 [ 0, %entry ], [ %count, %loop ]
  %q = udiv ${ty} %n, ${radix}
  %rem = urem ${ty} %n, ${radix}
  %d = ${ty==="i8"?"add i8 %rem, 0":"trunc "+ty+" %rem to i8"}
  %decimal = add i8 %d, 48
  %start = getelementptr i8, ptr %p, i64 -1
  %count = add i64 %len, 1
  ${radix===16?`%alpha = add i8 %d, ${letter}
  %is_digit = icmp ult i8 %d, 10
  %digit = select i1 %is_digit, i8 %decimal, i8 %alpha
  store i8 %digit, ptr %start, align 1`:"store i8 %decimal, ptr %start, align 1"}
  %done = icmp eq ${ty} %q, 0
  br i1 %done, label %finish, label %loop
finish:
  %s = insertvalue %slice poison, ptr %start, 0
  %result = insertvalue %slice %s, i64 %count, 1
  ret %slice %result
}`;
  return {name,ir};
}

export const padding=`define internal void @fmt.pad(i32 %fd, %slice %fill, i64 %n) {
entry:
  br label %loop
loop:
  %remaining = phi i64 [ %n, %entry ], [ %next, %put ]
  %done = icmp eq i64 %remaining, 0
  br i1 %done, label %end, label %put
put:
  call void @write_slice(i32 %fd, %slice %fill)
  %next = sub i64 %remaining, 1
  br label %loop
end:
  ret void
}`;
