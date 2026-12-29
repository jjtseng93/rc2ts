// A state record backed by Enumerate<I>, its Iterator implementation,
// and a blanket extension for ExactSizeIterator. Bind all field and local
// names from the source, including the gap length and iterator item type.
import {basename} from "node:path";
import {implementationItems,type Entry} from "./associated-impl-syntax";
import {bind,inside,print,read} from "./choice-head";
import {distinct} from "./expansion-bridge";
import type {Row} from "./item-syntax";
import {patternInputs} from "./pattern-method-inputs";
import type {RecordIndex} from "./record-index";
import {typeName} from "./record-fields";
import {itemEnd} from "./rust";
import {need} from "./traversal-model";

function adapter(items:Entry[]){
  const [state,iterator,trait,impl]=items;
  const record=bind(state.d.row,`pub struct @Adapter<@I>{
    @inner:Enumerate<@I>,@gap:usize,@len:usize,
  }`);
  if(!record)return;
  const it=read(iterator.d.row,`impl<@I> Iterator for @Adapter<@I> where @I:Iterator,{
    type Item=(usize,<@I as Iterator>::Item);
    fn next(&mut self)->Option<(usize,<@I as Iterator>::Item)>{
        self.@inner.next().map(|(@i,@elem)|(if @i<self.@gap{@i}else{@i+self.@len},@elem))
    }
    fn size_hint(&self)->(usize,Option<usize>){self.@inner.size_hint()}
  }`,record);
  const header=`fn @method(self,@expected:usize,@position:hir::DotDotPos,)->@Adapter<Self> where Self:Sized`;
  const tr=read(trait.d.row,"pub trait @Extend{"+header+";}",it);
  const a=read(impl.d.row,`impl<@T:ExactSizeIterator> @Extend for @T{
    ${header},{
        let @actual=self.len();
        @Adapter{
            @inner:self.enumerate(),
            @gap:@position.as_opt_usize().unwrap_or(@expected),
            @len:@expected-@actual,
        }
    }
  }`,tr);
  for(const group of [["inner","gap","len"],["i","elem"],["Adapter","Extend","I"],["Adapter","Extend","T"],["expected","position","actual"]])
    distinct(group.map(k=>a[k][0]));
  const code=[
    `export interface @Adapter<@I>{
    @inner:Enumerate<@I>
    @gap:usize
    @len:usize
}`,
    `export function implIterator<@I extends Iterator>(self:@Adapter<@I>){
    type Item=[usize,@I["Item"]]
    return {
        next():Option<[usize,@I["Item"]]>{
            return self.@inner.next().map((@i,@elem):Item=>[@i<self.@gap?@i:@i+self.@len,@elem])
        },
        size_hint():[usize,Option<usize>]{
            return self.@inner.size_hint()
        }
    }
}`,
    `export interface @Extend<Self>{
    @method(self:Self,@expected:usize,@position:hir.DotDotPos):@Adapter<Self>
}`,
    `export function impl<@T extends ExactSizeIterator>():@Extend<@T>{
    type Self=@T
    return {
        @method(self:Self,@expected:usize,@position:hir.DotDotPos):@Adapter<Self>{
            let @actual=self.len()
            return {
                @inner:self.enumerate(),
                @gap:@position.as_opt_usize().unwrap_or(@expected),
                @len:usize(@expected-@actual),
            }
        }
    }
}`,
  ];
  return code.map(t=>print(a,t));
}

const binding="impl FnMut(hir::BindingMode,HirId,Span,Ident)";
const methods=[
  [`pub fn @method(&self,mut @f:${binding}){
    self.walk_always(|@p|{
        if let PatKind::Binding(@mode,_,@ident,_)=@p.kind{
            @f(@mode,@p.hir_id,@p.span,@ident);
        }
    });
  }`,`    @method(self:hir.Pat,@f:FnMut<hir.BindingMode,HirId,Span,Ident>){
        self.walk_always(@p=>{
            if(@p.kind.tag===PatKind.Binding){
                let {binding_mode:@mode,ident:@ident}=@p.kind;
                @f(@mode,@p.hir_id,@p.span,@ident)
            }
        })
    }`],
  [`pub fn @method(&self,@f:&mut ${binding}){
    self.walk(|@p|match &@p.kind{
        PatKind::Or(@ps)=>{
            for @inner in *@ps{
                if !@inner.is_never_pattern(){
                    @inner.@method(@f);
                    break;
                }
            }
            false
        }
        PatKind::Binding(@mode,_,@ident,_)=>{
            @f(*@mode,@p.hir_id,@p.span,*@ident);
            true
        }
        _=>true,
    })
  }`,`    @method(self:hir.Pat,@f:FnMut<hir.BindingMode,HirId,Span,Ident>){
        self.walk(@p=>{
            switch(@p.kind.tag){
                case PatKind.Or:{
                    let {ps:@ps}=@p.kind
                    for(let @inner of @ps){
                        if(!@inner.is_never_pattern()){
                            Pat.@method(@inner,@f)
                            break
                        }
                    }
                    return false
                }
                case PatKind.Binding:{
                    let {binding_mode:@mode,ident:@ident}=@p.kind;
                    @f(@mode,@p.hir_id,@p.span,@ident)
                    return true
                }
                default:return true
            }
        })
    }`],
  [`pub fn @method(&self)->Option<Ident>{
    match self.kind{
        PatKind::Binding(BindingMode(ByRef::No,_),_,@ident,None)=>Some(@ident),
        _=>None,
    }
  }`,`    @method(self:hir.Pat):Option<Ident>{
        let kind=self.kind
        return kind.tag===PatKind.Binding && kind.binding_mode.by_ref===ByRef.No && kind.pat===null?Some(kind.ident):None
    }`],
  [`pub fn @method(&self,mut @f:impl FnMut(&QPath<'_>,HirId)){
    self.walk(|@p|match &@p.kind{
        PatKind::Or(_)=>false,
        PatKind::Expr(hir::PatExpr{hir_id,kind:hir::PatExprKind::Path(@path),..})=>{
            @f(@path,*hir_id);
            true
        }
        PatKind::TupleStruct(@path,..)|PatKind::Struct(@path,..)=>{
            @f(@path,@p.hir_id);
            true
        }
        _=>true,
    });
  }`,`    @method(self:hir.Pat,@f:FnMut<QPath,HirId>){
        self.walk(hir.paths(@p=>{
            switch(@p.kind.tag){
                case PatKind.Or:return false
                case PatKind.Expr:{
                    let {hir_id,kind}=@p.kind.expr
                    if(kind.tag===hir.PatExprKind.Path){
                        let {qpath:@path}=kind
                        @f(@path,hir_id)
                    }
                    return true
                }
                case PatKind.TupleStruct:case PatKind.Struct:{
                    let {qpath:@path}=@p.kind
                    @f(@path,@p.hir_id)
                    return true
                }
                default:return true
            }
        }))
    }`],
  [`pub fn @method(&self)->Option<hir::Mutability>{
    let mut @result=None;
    self.@each(|@annotation,_,_,_|match @annotation{
        hir::BindingMode::REF if @result.is_none()=>@result=Some(hir::Mutability::Not),
        hir::BindingMode::REF_MUT=>@result=Some(hir::Mutability::Mut),
        _=>{}
    });
    @result
  }`,`    @method(self:hir.Pat):Option<hir.Mutability>{
        let @result:Option<hir.Mutability>=None
        Pat.@each(self,@annotation=>{
            switch(@annotation){
                case hir.BindingMode.REF:if(@result.is_none())@result=Some(hir.Mutability.Not);break;
                case hir.BindingMode.REF_MUT:@result=Some(hir.Mutability.Mut);break;
            }
        })
        return @result
    }`],
] as const;

function visitorMethods(entry:Entry,notes:(end:number)=>Row){
  const {body}=read(entry.d.row,"impl hir::Pat<'_> @@body");
  const members=inside(body),offset=entry.at+entry.d.row.length-body.length+1;
  const names=new Set<string>(),render:Row=[];
  let all:string|undefined,called:string|undefined;
  for(let i=0;i<members.length;){
    const end=itemEnd(members,i);
    need(end>i,"pattern method");
    const row=members.slice(i,end);
    const match=methods.map(([rs,ts],n)=>({a:bind(row,rs),ts,n})).find(m=>m.a);
    need(match?.a,"pattern visitor implementation");
    const {a,ts,n}=match,name=typeName(a.method[0]);
    need(!names.has(name)&&name!=="constructor","duplicate pattern method");
    names.add(name);
    if(n===0)all=name;
    if(a.each)called=a.each[0];
    const locals=Object.keys(a).filter(k=>!["method","inner","each"].includes(k)).map(k=>a[k][0]);
    distinct(locals);
    if(a.inner)distinct([a.inner[0],a.f[0],a.ps[0]]);
    const code=print(a,ts).replace(/\b(binding_mode|ident|ps|qpath):\1\b/g,"$1");
    render.push([...notes(offset+end).map(c=>"    "+c),code].join("\n"));
    i=end;
  }
  need(render.length>0&&(!called||called===all),"binding traversal method");
  return "export const Pat={\n"+render.join(",\n")+"\n}";
}

export function patternIterators(tokens:Row,index?:()=>RecordIndex){
  if(!index||!["Enumerate","ExactSizeIterator","PatKind","DotDotPos","hir"].every(t=>tokens.includes(t)))return;
  const pack=implementationItems(tokens,["struct","impl","trait"]);
  if(!pack||pack.items.length!==5)return;
  const {items,notes}=pack;
  if(items.map(i=>i.kind).join()!=="struct,impl,trait,impl,impl")return;
  const head=tokens.filter(t=>!t.startsWith("//")).slice(0,items[0].at);
  if(!bind(head,`use std::iter::Enumerate;
    use rustc_hir_id::HirId;
    use rustc_span::{Ident,Span};
    use crate::QPath;
    use crate::hir::{self,BindingMode,ByRef,PatKind};`))return;
  const parts=adapter(items);
  if(!parts)return;
  const ctx=index(),name=basename(ctx.scope.file,".rs");
  const out=[...notes(items[0].at),
    `import {Enumerate,HirId,Ident,Span,QPath,hir,ByRef,PatKind,Option,usize,ExactSizeIterator,Iterator,FnMut,None,Some} from "./${name}.api"`];
  for(let i=0;i<parts.length;i++)out.push("",...notes(items[i+1].at),parts[i]);
  out.push("",...notes(items[4].at+1),visitorMethods(items[4],notes),...notes(Infinity),"");
  patternInputs(ctx);
  return out.join("\n");
}
