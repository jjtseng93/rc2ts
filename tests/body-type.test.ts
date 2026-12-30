import {expect,test} from "bun:test";
import {rustTokens} from "../src/rust";
import {
  parseBodyArgument,parseBodyBounds,parseBodyParam,parseBodyPredicate,parseBodyType,
  renderBodyArgument,renderBodyBounds,renderBodyParam,renderBodyPath,renderBodyType,
  type BodyTypeView,
} from "../src/body-type";

const read=(s:string)=>parseBodyType(rustTokens(s));
const render=(s:string,view?:BodyTypeView)=>renderBodyType(read(s),view);

test("generated paths retain the macro's defining crate and lock scope",()=>{
  const t=parseBodyType(["$crate:some-lib-1.0@2","::","Inner"]);
  expect(t).toMatchObject({kind:"path",path:{segments:["$crate:some-lib-1.0@2","Inner"]}});
  expect(()=>renderBodyType(t)).toThrow(SyntaxError);
  expect(renderBodyType(t,{path:p=>p.segments[0]==="$crate:some-lib-1.0@2"?"Lib2.Inner":undefined})).toBe("Lib2.Inner");
  expect(()=>parseBodyType(["lib","::","$crate:some-lib-1.0@2"])).toThrow(SyntaxError);
});

test("references, pointers, slices, arrays and tuples keep their distinct shapes",()=>{
  const text="&'x mut [Option<(u64, &'x str)>]";
  expect(read(text)).toMatchObject({
    kind:"reference",lifetime:"x",mutable:true,row:rustTokens(text),
    target:{kind:"slice",element:{kind:"path",path:{segments:["Option"],args:[[
      {kind:"type",type:{kind:"tuple",items:[{kind:"path"},{kind:"reference",lifetime:"x",mutable:false}]}}
    ]]}}}
  });
  expect(render(text)).toBe("RefMut<$x, Slice<Option<[bigint, Ref<$x, string>]>>>");
  expect(render("((i16,), (u128), (), *const u8, *mut [i32; N])"))
    .toBe("[[number], (bigint), void, ConstPtr<number>, MutPtr<FixedArray<number, N>>]");
  expect(read("&&'x mut T")).toMatchObject({kind:"reference",mutable:false,
    target:{kind:"reference",mutable:true,lifetime:"x",row:rustTokens("&'x mut T")}});
  expect(render("[bool; 1_024]")).toBe("FixedArray<boolean, 1024>");
  const length="size_of::<Result<&'_ [()], ErrorGuaranteed>>()";
  expect(read("[u8; "+length+"]")).toMatchObject({kind:"array",length:rustTokens(length)});
  expect(()=>render("[u8; "+length+"]")).toThrow(SyntaxError);
  expect(render("[u8; "+length+"]",{constant:r=>r.join("")===length.replaceAll(" ","")?"ABI.Size":undefined}))
    .toBe("FixedArray<number, ABI.Size>");
});

test("qualified paths carry trait, receiver, segment arguments and associated bindings",()=>{
  const text="<crate::模型<'tcx, T> as 解碼<Context = C>>::Item<'a>";
  const t=read(text);
  if(t.kind!=="path")throw Error("path expected");
  expect(t.path).toMatchObject({row:rustTokens(text),segments:["Item"],
    qualifier:{type:{kind:"path",path:{segments:["crate","模型"]}},trait:{segments:["解碼"],args:[[
      {kind:"binding",name:"Context",type:{kind:"path",path:{segments:["C"]}}}
    ]]}},args:[[{kind:"lifetime",name:"a"}]]});
  expect(()=>renderBodyPath(t.path)).toThrow(SyntaxError);
  const view:BodyTypeView={
    path:(path,args,render)=>{
      if(!path.qualifier)return;
      expect(path.qualifier.trait?.segments).toEqual(["解碼"]);
      return "DecodedItem<"+render(path.qualifier.type)+", "+args[0][0]+">";
    },
    lifetime:name=>"Life_"+name
  };
  expect(renderBodyType(t,view)).toBe("DecodedItem<crate.模型<Life_tcx, T>, Life_a>");
  expect(render("<T as crate::Trait<U>>::Output")).toBe('(crate.Trait<U> & { Self: T })["Output"]');
  expect(render("Self::Result")).toBe('Self["Result"]');
  expect(render("::path::r#class::Thing<'_>")).toBe("path.$class.Thing<$_>");
  expect(render("super::Thing<infer::Ty<'x>>")).toBe("$super.Thing<$infer.Ty<$x>>");
  expect(render("any::Value<unknown>")).toBe("$any.Value<$unknown>");
  expect(render("Box::<T>")).toBe("Box<T>");
  const g=parseBodyArgument(rustTokens("Item<'x> = Vec<T>"));
  expect(g).toMatchObject({kind:"binding",name:"Item",args:[{kind:"lifetime",name:"x"}]});
  expect(()=>renderBodyArgument(g)).toThrow(SyntaxError);
  expect(renderBodyArgument(g,{argument:(a,r)=>a.kind==="binding"?r(a.type):undefined})).toBe("Vec<T>");
  expect(renderBodyArgument(parseBodyArgument(rustTokens("Item: Read + Send")))).toBe("{ Item: Read & Send }");
  expect(parseBodyArgument(rustTokens("{ (1 << 2) + N }"))).toMatchObject({kind:"const",value:rustTokens("{ (1 << 2) + N }")});
  expect(render("Matrix<f32, 4, 3>")).toBe("Matrix<number, 4, 3>");
});

test("higher-ranked function types and trait object callable notation",()=>{
  const text="for<'a> unsafe extern \"C\" fn(arg1: u32, _: &'a T, *const u8) -> !";
  const t=read(text);
  expect(t).toMatchObject({kind:"fn",unsafe:true,abi:'"C"',binders:[{kind:"lifetime",name:"a"}],
    params:[{name:"arg1"},{name:"_",type:{kind:"reference",lifetime:"a"}},{type:{kind:"pointer"}}],result:{kind:"never"}});
  expect(renderBodyType(t)).toBe('UnsafeFn<ExternFn<"C", <$a>(arg1: number, arg1$: Ref<$a, T>, arg2: ConstPtr<number>) => never>>');
  expect(render("fn()")).toBe("() => void");
  expect(render("for<'r> fn(&'r bool) -> &'r bool")).toBe("<$r>(arg0: Ref<$r, boolean>) => Ref<$r, boolean>");
  expect(read("unsafe extern fn(i32, ...)")).toMatchObject({kind:"fn",abi:'"C"',variadic:true});
  expect(()=>render("unsafe extern fn(i32, ...)")).toThrow(SyntaxError);
  const object=read("dyn for<'b> FnOnce(&'b Ty<'tcx>, Level) -> Diag<'b> + DynSend + 'static");
  expect(object).toMatchObject({kind:"dyn",bounds:[
    {kind:"trait",binders:[{name:"b"}],path:{segments:["FnOnce"],call:{params:[{kind:"reference"},{kind:"path"}],result:{kind:"path"}}}},
    {kind:"trait",path:{segments:["DynSend"]}},{kind:"lifetime",name:"static"}
  ]});
  expect(render("impl Iterator<Item = &'a T> + use<>")).toBe("Impl<Iterator<{ Item: Ref<$a, T> }> & Capture>");
  expect(render("impl Sized + use<'a, T>")).toBe("Impl<Sized & Capture<$a, T>>");
  expect(render("dyn Send + Sync",{bound:(b,_,path)=>b.kind==="trait"?"Host."+path(b.path):undefined}))
    .toBe("Dyn<Host.Send & Host.Sync>");
});

test("generic parameters and where predicates retain constraints and defaults",()=>{
  const parse=(s:string)=>parseBodyParam(rustTokens(s));
  expect(renderBodyParam(parse("'a: 'b + 'static"))).toBe("$a extends $b & $static");
  expect(renderBodyParam(parse("T: Copy + ?Sized = Vec<bool>"))).toBe("T extends Copy & Relaxed<Sized> = Vec<boolean>");
  expect(renderBodyParam(parse("const N: usize = 4"))).toBe("N extends number = 4");
  const b=parseBodyBounds(rustTokens("~const Clone + [const] Eq + 'a"));
  expect(b).toMatchObject([{kind:"trait",constant:"~const"},{kind:"trait",constant:"[const]"},{kind:"lifetime",name:"a"}]);
  expect(renderBodyBounds(b)).toBe('ConstBound<"~const", Clone> & ConstBound<"[const]", Eq> & $a');
  expect(parseBodyPredicate(rustTokens("for<'a> &'a T: IntoIterator<Item = &'a U> + Send")))
    .toMatchObject({kind:"type",binders:[{kind:"lifetime",name:"a"}],type:{kind:"reference",lifetime:"a"},
      bounds:[{path:{segments:["IntoIterator"],args:[[{kind:"binding",name:"Item"}]]}},{path:{segments:["Send"]}}]});
  expect(parseBodyPredicate(rustTokens("'tcx: 'a"))).toMatchObject({kind:"lifetime",name:"tcx",bounds:[{name:"a"}]});
  expect(parseBodyPredicate(rustTokens("T::Item = U"))).toMatchObject({kind:"equal",value:{kind:"path"}});
  const decorated=parse("#[attr(測試)] T: Copy");
  expect(decorated.attrs).toEqual([rustTokens("attr(測試)")]);
  expect(()=>renderBodyParam(decorated)).toThrow(SyntaxError);
  expect(renderBodyParam(decorated,{param:p=>p.name})).toBe("T");
});

test("the caller resolves type syntax before or after visiting nested arguments",()=>{
  const t=read("&'a mut crate::Ty<'a, Vec<u32>>");
  const order:string[]=[];
  const result=renderBodyType(t,{
    type:(t,render)=>{
      order.push(t.kind);
      if(t.kind==="reference")return "Borrow<"+render(t.target)+">";
    },
    path:(p,args)=>{
      if(p.segments.join("::")==="crate::Ty")return "LocalTy<"+args.at(-1)!.join(", ")+">";
      if(p.segments[0]==="Vec")return "Vector<"+args[0][0]+">";
    },
  });
  expect(result).toBe("Borrow<LocalTy<$a, Vector<number>>>");
  expect(order).toEqual(["reference","path","path","path"]);
  expect(()=>render("Option<_>")).toThrow(SyntaxError);
  expect(render("Option<_>",{type:t=>t.kind==="infer"?"u32":undefined})).toBe("Option<u32>");
  expect(read('ty_macro!([Token], "測試🦀")')).toMatchObject({kind:"macro",input:["[","Token","]",",",'"測試🦀"']});
  expect(()=>render("ty_macro!()")).toThrow(SyntaxError);
});

test("the type reader rejects partial syntax, invalid binders and unmatched delimiters",()=>{
  for(const text of ["","&","*T","[T;]","[T; N, M]","[T; (A]]","&'","'a","(T,,U)","T U","<T as U>",
    "T::","Vec<T","Vec<T>>","Vec<,T>","Vec<>","Vec<Assoc = >","Vec<Assoc: >","Fn() ->",
    "for<T> fn(T)","for<'_> fn()","fn(x:)","fn(u32,,bool)","fn() ->","unsafe fn","dyn","impl Copy +",
    "impl Copy + use<Vec<T>>","m!{([)]}","m!","r#Self","r#_"])
    expect(()=>read(text),text).toThrow(SyntaxError);
  for(const text of ["'a: Sized","const N","const N:","'static","T=U extra"])
    expect(()=>parseBodyParam(rustTokens(text)),text).toThrow(SyntaxError);
  for(const text of ["'a: T","T","T:","T: Foo U"])
    expect(()=>parseBodyPredicate(rustTokens(text)),text).toThrow(SyntaxError);
});
