// Shared byte-coverage predicates belong to the same projection as the
// ABI receiver methods. All consumers must request the same definitions.
import type {ReceiverGraph} from "./receiver-contract";
import {read,print} from "./choice-head";
import {definition} from "./expansion-bridge";
import {implementations} from "./receiver-inputs";
import {members} from "./receiver-types";
import {need} from "./traversal-model";

export function paddingPredicates(g:ReceiverGraph){
  const p=g.base;
  const items=p.scope.source().items;
  if(!items.has("layout_is_noundef")||!items.has("fields_are_noundef")||!p.items.has("ArgAbi"))return;
  const abi=definition(p.scope,"Size","struct","rustc_abi");
  const inputs=g.sections.get(abi);
  const scalar=inputs?.items.get("Scalar");
  need(inputs&&scalar&&inputs.shared?.items.has("HasDataLayout"),"byte coverage inputs");
  for(const k of ["BackendRepr","FieldsShape","HasDataLayout","Variants"]){
    definition(p.scope,k,k==="HasDataLayout"?"trait":"enum",abi.id);
    p.request(p.scope.find([k])!,k,inputs.spec);
  }
  const s=abi.find(["Scalar"])!;
  const sizes=[...implementations(s)].flatMap(({row,open,trait})=>trait.length?[]:[...members(row,open)])
    .filter(d=>d.row[d.start+1]==="size");
  need(sizes.length===1&&sizes[0].vis==="pub","scalar size receiver");
  read(sizes[0].row.slice(sizes[0].start),"fn size(self,cx:&impl HasDataLayout)->Size @@body");
  const size=sizes[0].row.slice(sizes[0].start);
  scalar.rs+=" pub "+size.slice(0,size.indexOf("{")).join(" ")+";";
  scalar.ts=scalar.ts.replace(/};$/,"    size(cx: HasDataLayout): Size;\n};");

  function predicate(name:string,pattern:string,code:string){
    const d=items.get(name)!;
    need(!d.attrs.length&&!d.vis,"private coverage predicate");
    const env=read(d.row.slice(d.start),pattern);
    p.functions.set(name,{rs:d.row.join(" "),ts:print(env,code)});
  }
  predicate("layout_is_noundef",`fn layout_is_noundef<'@a, @Ty, @C>(@layout: TyAndLayout<'@a, @Ty>, @cx: &@C) -> bool
where
    @Ty: TyAbiInterface<'@a, @C> + Copy,
    @C: HasDataLayout,
{
    match @layout.backend_repr {
        BackendRepr::Scalar(scalar) => !scalar.is_uninit_valid(),
        BackendRepr::ScalarPair { a: @s1, b: @s2, b_offset: _ } => {
            !@s1.is_uninit_valid()
                && !@s2.is_uninit_valid()

                && @s1.size(@cx) + @s2.size(@cx) == @layout.size
        }
        BackendRepr::Memory { .. } => match @layout.fields {
            FieldsShape::Primitive | FieldsShape::Union(_) => false,

            FieldsShape::Array { stride: _, count } => {
                count == 0 || layout_is_noundef(@layout.field(@cx, 0), @cx)
            }
            FieldsShape::Arbitrary { .. } => {



                matches!(@layout.variants, Variants::Single { .. }) && fields_are_noundef(@layout, @cx)
            }
        },
        BackendRepr::SimdVector { .. } | BackendRepr::SimdScalableVector { .. } => false,
    }
}`,`export function layout_is_noundef<$@a,@Ty extends TyAbiInterface<$@a,@C,@Ty>,@C extends HasDataLayout>(@layout:TyAndLayout<$@a,@Ty>,@cx:@C):bool{
    let repr=@layout.backend_repr
    switch(repr.tag){
        case BackendRepr.Scalar:return !repr.data.is_uninit_valid()
        case BackendRepr.ScalarPair:{
            let {a:@s1,b:@s2}=repr
            return !@s1.is_uninit_valid()
                && !@s2.is_uninit_valid()
                && @s1.size(@cx).add(@s2.size(@cx)).bytes()==@layout.size.bytes()
        }
        case BackendRepr.Memory:switch(@layout.fields.tag){
            case FieldsShape.Primitive:case FieldsShape.Union:return false
            case FieldsShape.Array:return @layout.fields.count_==0n||layout_is_noundef(@layout.field(@cx,0),@cx)
            case FieldsShape.Arbitrary:return @layout.variants.kind==Variants.Single&&fields_are_noundef(@layout,@cx)
        }
        case BackendRepr.SimdVector:case BackendRepr.SimdScalableVector:return false
    }
}`);
  predicate("fields_are_noundef",`fn fields_are_noundef<'@a, @Ty, @C>(@layout: TyAndLayout<'@a, @Ty>, @cx: &@C) -> bool
where
    @Ty: TyAbiInterface<'@a, @C> + Copy,
    @C: HasDataLayout,
{
    let mut @cursor = Size::ZERO;
    for @i in @layout.fields.index_by_increasing_offset() {
        let @field = @layout.field(@cx, @i);
        if @field.size == Size::ZERO {
            continue;
        }
        if @layout.fields.offset(@i) != @cursor {
            return false;
        }
        if !layout_is_noundef(@field, @cx) {
            return false;
        }
        @cursor += @field.size;
    }
    @cursor == @layout.size
}`,`function fields_are_noundef<$@a,@Ty extends TyAbiInterface<$@a,@C,@Ty>,@C extends HasDataLayout>(@layout:TyAndLayout<$@a,@Ty>,@cx:@C):bool{
    let @cursor=Size.ZERO
    for(let @i of @layout.fields.index_by_increasing_offset()){
        let @field=@layout.field(@cx,@i)
        if(@field.size.bytes()==0n){
            continue
        }
        if(@layout.fields.offset(@i).bytes()!=@cursor.bytes()){
            return false
        }
        if(!layout_is_noundef(@field,@cx)){
            return false
        }
        @cursor=@cursor.add(@field.size)
    }
    return @cursor.bytes()==@layout.size.bytes()
}`);
}

// Target-specific accessors join the graph after initial receiver discovery.
export function stackOptions(g:ReceiverGraph){
  const p=g.base;
  if(!p.functions.has("layout_is_noundef")||!p.functions.has("fields_are_noundef"))return;
  const spec=definition(p.scope,"HasTargetSpec","trait","rustc_target::spec");
  const port=g.sections.get(spec);
  if(port){
    port.compat.add("u32");port.compat.add("bool");port.compat.add("Option");
    for(const [name,kind,rs,ts] of [
      ["X86Abi","struct","struct X86Abi{pub regparm:Option<u32>,pub reg_struct_return:bool,}",
        "export interface X86Abi { regparm: Option<u32>; reg_struct_return: bool }"],
      ["HasX86AbiOpt","trait","trait HasX86AbiOpt{fn x86_abi_opt(&self)->X86Abi;}",
        "export interface HasX86AbiOpt { x86_abi_opt(): X86Abi }"]
    ]){
      definition(spec,name,kind,spec.id);
      const d=spec.source().items.get(name)!;
      need(d.vis==="pub","public target ABI");
      read(d.row.slice(d.start),rs);
      port.add(spec.find([name])!,d.row.join(" "),ts);
    }
  }
}
