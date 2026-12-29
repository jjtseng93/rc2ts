// A private indexed collection with a read-only Index impl and a separate
// owner that fills pending slots. The explicit negative IndexMut impl is
// checked before admitting updates through the owner's matched place.
import {implementationItems} from "./associated-impl-syntax";
import {read,print} from "./choice-head";
import {localInputs} from "./codegen-local-inputs";
import {message} from "./flow-bindings";
import type {Row} from "./item-syntax";
import {verifyEvent} from "./linked-schema";
import type {RecordIndex} from "./record-index";
import {variable} from "./sequence-expr";
import {need} from "./traversal-model";

export function localSlots(tokens:Row,get:()=>RecordIndex){
  if(!tokens.includes("IndexMut")||!tokens.includes("PendingOperand")||!tokens.includes("iter_enumerated"))return;
  const plan=implementationItems(tokens,["struct","impl"]);
  if(!plan||plan.items.length!==5)return;
  const [decl,index,negative,ops,owner]=plan.items;
  if(decl.kind!=="struct"||index.kind!=="impl")return;
  let a=read(decl.d.row,`pub(super) struct @names<'@t,@V>{
    @rows:IndexVec<mir::Local,LocalRef<'@t,@V>>,
  }`);
  a=read(index.d.row,`impl<'@t,@V> Index<mir::Local> for @names<'@t,@V>{
    type Output=LocalRef<'@t,@V>;
    #[inline] fn index(&self,@index:mir::Local)->&LocalRef<'@t,@V>{&self.@rows[@index]}
  }`,a);
  a=read(negative.d.row,`impl<'@t,@V,@I:?Sized> !IndexMut<@I> for @names<'@t,@V>{}`,a);
  a=read(ops.d.row,`impl<'@t,@V> @names<'@t,@V>{
    pub(super) fn @empty()->@names<'@t,@V>{@names{@rows:IndexVec::default()}}
    pub(super) fn @indices(&self)->impl DoubleEndedIterator<Item=mir::Local>+Clone+'@t{
      self.@rows.indices()
    }
  }`,a);
  a=read(owner.d.row,`impl<'@A,'@t,@B:BuilderMethods<'@A,'@t>> FunctionCx<'@A,'@t,@B>{
    pub(super) fn @init(&mut self,@input:Vec<LocalRef<'@t,@B::Value>>){
      assert!(self.@slot.@rows.is_empty());
      self.@slot.@rows=IndexVec::from_raw(@input);
      for (@key,@value) in self.@slot.@rows.iter_enumerated(){
        match @value{
          LocalRef::Place(_)|LocalRef::UnsizedPlace(_)|LocalRef::PendingOperand=>(),
          LocalRef::Operand(@payload)=>{
            let @expected=self.monomorphize(self.mir.local_decls[@key].ty);
            if @expected!=@payload.layout.ty{warn!(@@warning,@payload.layout.ty);}
          }
        }
      }
    }
    pub(super) fn @define(&mut self,@local:mir::Local,mut @op:OperandRef<'@t,@B::Value>){
      let @ty=self.monomorphize(self.mir.local_decls[@local].ty);
      if @ty!=@op.layout.ty{
        debug!(@@info);
        with_no_trimmed_paths!(debug!(?@op.layout.ty));
        with_no_trimmed_paths!(debug!(?@ty));
        @op.layout.ty=@ty;
      }
      match &mut self.@slot.@rows[@local]{
        @binding @@at LocalRef::PendingOperand=>*@binding=LocalRef::Operand(@op),
        _=>bug!(@@error),
      }
    }
  }`,a);
  const ctx=get(),s=ctx.scope;
  need(a.at[0]==="@"&&s.prelude("assert"),"mutable slot pattern");
  const name=(key:string)=>a[key][0];
  for(const vars of [["input","key","value","payload","expected"],["local","op","ty","binding"]]){
    const taken=new Set(["self","LocalRef","IndexVec","debug","warn","bug","assert","with_no_trimmed_paths"]);
    for(const key of vars){
      const id=variable(name(key));
      need(!taken.has(id),"shadowed slot binding "+id);
      taken.add(id);
    }
  }
  need(new Set([name("indices"),name("empty"),"index",name("rows"),"Output"]).size===5&&
    new Set([name("init"),name("define"),name("slot"),"mir","monomorphize"]).size===5,"duplicate context member");
  const warning=message(name("warning")),info=message(name("info")),error=message(name("error"));
  need(warning.match(/[{}]/g)?.length===4&&warning.indexOf("{"+name("expected")+":?}")>=0&&
    warning.includes("{:?}")&&!/[{}]/.test(info+error),"unverified diagnostic arguments");
  verifyEvent(s,"warn",[name("warning"),",",name("payload"),".","layout",".","ty"],"warn");
  verifyEvent(s,"debug",a.info);
  for(const field of [[name("op"),".","layout",".","ty"],a.ty]){
    verifyEvent(s,"debug",["?",...field]);
    read(s.expand(["with_no_trimmed_paths"],["debug","!","(","?",...field,")"])??[],
      "{ let _guard=@guard::new();debug!(?@@@field) }",{field});
  }
  need(s.macro(["bug"])?.owner.id==="rustc_span::macros","bug macro");
  read(s.expand(["bug"],a.error)??[],
    "@@crate::macros::bug_impl(None,std::format_args!(@@error),Location::caller())",{error:a.error});
  const {data,flags,api}=localInputs(ctx,plan.groups.flat(),name("names"),name("slot"));
  // Preserve comments independently of the captured Rust tokens.
  const next=plan.notes;
  function notes(end:number,n=0){
    return next(end).map(line=>" ".repeat(n)+line+"\n").join("");
  }
  function render(chunks:TemplateStringsArray,...values:string[]){
    return chunks.map((chunk,i)=>print(a,chunk)+(values[i]??"")).join("");
  }
  const init=owner.at+owner.d.row.indexOf("for");
  const update=owner.at+owner.d.row.lastIndexOf("if");
  const imports=`import {Index,IndexVec,DoubleEndedIterator,Clone,Vec} from "${api}";
import * as mir from "${data}";
import {with_no_trimmed_paths} from "${flags}";
import {debug,warn} from "@rc2ts/flow";
import {bug,FunctionCx as Cx,LocalRef,OperandRef,BuilderMethods,assert} from "${api}";`;
  const payload=name("payload")==="op"?"op":"op:"+name("payload");
  return render`${notes(decl.at+1)}${imports}

export class @names<@t,@V> implements Index<mir.Local>{
    private constructor(public @rows:IndexVec<mir.Local,LocalRef<@t,@V>>){}
${notes(index.at+1,4)}    declare Output:LocalRef<@t,@V>;
    index(@index:mir.Local): LocalRef<@t,@V> {
        return this.@rows.at(@index)
    }
${notes(ops.at+1,4)}    public static @empty<@t,@V>(): @names<@t,@V> {
        return new @names(IndexVec.default())
    }
    public @indices():DoubleEndedIterator<mir.Local> & Clone{return this.@rows.indices()}
}
${notes(owner.at+1)}export class FunctionCx<@A,@t,@B extends BuilderMethods<@A,@t>> extends Cx<@A,@t,@B>{
    public @init(@input: Vec<LocalRef<@t,@B['Value']>>) {
        let self=this;
        assert(self.@slot.@rows.is_empty());
        self.@slot.@rows = IndexVec.from_raw(@input);
${notes(init+1,8)}        for (let [@key,@value] of self.@slot.@rows.iter_enumerated()){
            switch(@value.tag){
                case LocalRef.Place:
                case LocalRef.UnsizedPlace:
                case LocalRef.PendingOperand:break;
                case LocalRef.Operand:{
                    let {${payload}}=@value;
                    let @expected = self.monomorphize(self.mir.local_decls(@key).ty);
                    if(@expected !== @payload.layout.ty){
                        warn(${warning})?.(@expected,@payload.layout.ty);
                    }
                }
            }
        }
    }
${notes(update,4)}    public @define(@local:mir.Local,@op:OperandRef<@t,@B['Value']>){
        let self=this;
        let @ty = self.monomorphize(self.mir.local_decls(@local).ty);
        if(@ty !== @op.layout.ty){
${notes(Infinity,12)}            debug(${info});
            with_no_trimmed_paths(debug,${JSON.stringify(name("op")+".layout.ty")},@op.layout.ty);
            with_no_trimmed_paths(debug,${JSON.stringify(name("ty"))},@ty);
            @op.layout.ty = @ty;
        }
        let @binding=self.@slot.@rows.at(@local);
        if(@binding.tag===LocalRef.PendingOperand) self.@slot.@rows.set(@local,LocalRef.operand(@op));
        else bug(${error});
    }
}
`;
}
