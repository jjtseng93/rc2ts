// Allocation operations on a borrowed compiler context. Do not take a
// dependency on a particular implementation of the public interface.
import {inside,print,read,type Captures} from "./choice-head";
import {distinct} from "./expansion-bridge";
import type {Row} from "./item-syntax";
import {itemEnd} from "./rust";
import {top} from "./fragment";
import type {RecordIndex} from "./record-index";
import {need} from "./traversal-model";
import {visitorSource} from "./visitor-source";
import {allocationInputs} from "./allocator-inputs";

const scope="AllocId AllocInit AllocRange Allocation ConstAllocation Pointer Scalar Size TyAndLayout Ty Mutability CompilerCtxt Tables Bridge Ok Err Vec Some None u64 u8 Option Result alloc_range".split(" ");

function names(a:Captures){
  // A range parameter can shadow the free constructor if it is not called.
  const imports=a.range?scope.filter(k=>k!=="alloc_range"):scope;
  distinct([...imports,...Object.values(a).map(v=>v[0])]);
}

// Lower one or more writes followed by Ok. The allocation is mutable, a
// failed write stops the sequence before the next range is evaluated.
function writes(body:Row,a:Captures){
  const out:string[]=[];
  let tail=body;
  while(tail[0]!=="Ok"){
    const end=top(tail,";");
    need(end>0&&end<tail.length,"scalar write boundary");
    const write=read(tail.slice(0,end+1),`@target.write_scalar(&@cx.tcx,alloc_range(@@@start,@@@len),@value)
      .map_err(|@error| @B::Error::from_internal(@error))?;`,a);
    function size(tokens:Row){
      const x=tokens[0];
      if(tokens.join("")==="Size::ZERO")return "Size.ZERO";
      if(tokens.length===1&&(x===a.len?.[0]||x===a.width?.[0]))return x;
      need(x===a.scalar_meta?.[0]&&tokens.join("")===x+".size()","scalar range");
      return x+".size()";
    }
    const {start,len,value}=write;
    need(write.error[0]!==a.B[0],"shadowed error constructor");
    need([a.scalar?.[0],a.scalar_ptr?.[0],a.scalar_meta?.[0]].includes(value[0]),"initialized scalar");
    const slot="$write"+out.length;
    out.push(print(a,`    let ${slot}=@target.write_scalar(@cx.tcx,alloc_range(${size(start)},${size(len)}),${value[0]});
    if(!${slot}.ok)return Err(@B.Error.from_internal(${slot}.error));`));
    tail=tail.slice(end+1);
  }
  read(tail,"Ok(@target)",a);
  need(out.length>0,"missing initialization");
  return out.join("\n")+"\n"+print(a,"    return Ok(@target)");
}

function lower(row:Row){
  const start=top(row,"{");
  const head=row.slice(0,start),body=inside(row.slice(start));
  const prefix="pub fn @name<'@tcx,@B:Bridge>";
  const fn=`export function @name<@tcx,@B extends Bridge>(`;
  function emit(a:Captures,code:string){
    names(a);
    return {name:a.name[0],code:print(a,fn+code+"\n}")};
  }
  if(body.includes("layout_of")){
    const a=read(head,prefix+`(@cx:&CompilerCtxt<'@tcx,@B>,@ty:Ty<'@tcx>,)
      ->Result<TyAndLayout<'@tcx,Ty<'@tcx>>,&'@tcx layout::LayoutError<'@tcx>>`);
    read(body,"@cx.tcx.layout_of(@cx.typing_env().as_query_input(@ty))",a);
    return emit(a,`
    @cx:CompilerCtxt<@tcx,@B>,
    @ty:Ty<@tcx>,
):Result<TyAndLayout<@tcx,Ty<@tcx>>,layout.LayoutError<@tcx>>{
    return @cx.tcx.layout_of(@cx.typing_env().as_query_input(@ty))`);
  }
  if(body.includes("write_scalar")){
    const slice=body.includes("from_pointer");
    const args=slice?"@id:AllocId,@meta:u64,":"@scalar:Scalar,";
    const h=read(head,prefix+"(@layout:TyAndLayout<'@tcx,Ty<'@tcx>>,"+args+
      "@cx:&CompilerCtxt<'@tcx,@B>,)->Result<Allocation,@B::Error>");
    const p=body.indexOf("write_scalar")-2;
    const a=read(body.slice(0,p),slice?`
      let @ptr=Pointer::new(@id.into(),Size::ZERO);
      let @scalar_ptr=Scalar::from_pointer(@ptr,&@cx.tcx);
      let @scalar_meta:Scalar=Scalar::from_target_usize(@meta,&@cx.tcx);
      let mut @target=Allocation::new(@layout.size,@layout.align,AllocInit::Uninit,Mutability::Mut,());
      let @width=@cx.tcx.data_layout.pointer_size();`:`
      let @len=@scalar.size();
      let mut @target=Allocation::new(@len,@layout.align,AllocInit::Uninit,Mutability::Mut,());`,h);
    const init=slice?`    const {Pointer,Scalar,Allocation,@B}=@cx;
    let @ptr=Pointer.new(@id.into(),Size.ZERO);
    let @scalar_ptr=Scalar.from_pointer(@ptr,@cx.tcx);
    let @scalar_meta:Scalar=Scalar.from_target_usize(@meta,@cx.tcx);
    let @target=Allocation.new(@layout.size,@layout.align,AllocInit.Uninit,Mutability.Mut,undefined);
    let @width=@cx.tcx.data_layout.pointer_size();`:`    const {Allocation,@B}=@cx;
    let @len=@scalar.size();
    let @target=Allocation.new(@len,@layout.align,AllocInit.Uninit,Mutability.Mut,undefined);`;
    const binder=a.B[0]==="B"?init:init.replace(",@B}",",B:@B}");
    return emit(a,`
    @layout:TyAndLayout<@tcx,Ty<@tcx>>,
    ${slice?"@id:AllocId,\n    @meta:u64,":"@scalar:Scalar,"}
    @cx:CompilerCtxt<@tcx,@B>,
):Result<Allocation,@B["Error"]>{
${binder}
${writes(body.slice(p),a)}`);
  }
  if(body.includes("unwrap_memory")){
    const h=read(head,prefix+"(@id:AllocId,@cx:&CompilerCtxt<'@tcx,@B>,)->ConstAllocation<'@tcx>");
    const a=read(body,"let @alloc=@cx.tcx.global_alloc(@id).unwrap_memory();@alloc",h);
    return emit(a,`
    @id:AllocId,
    @cx:CompilerCtxt<@tcx,@B>,
):ConstAllocation<@tcx>{
    let @alloc=@cx.tcx.global_alloc(@id).unwrap_memory();
    return @alloc`);
  }
  const h=read(head,prefix+`(
      @alloc:&rustc_middle::mir::interpret::Allocation,@range:AllocRange,
      @tables:&mut Tables<'@tcx,@B>,@cx:&CompilerCtxt<'@tcx,@B>,
    )->@B::Allocation`);
  const a=read(body,`let mut @bytes:Vec<Option<u8>>=@alloc
      .inspect_with_uninit_and_ptr_outside_interpreter(@range.start.bytes_usize()..@range.end().bytes_usize(),)
      .iter().copied().map(Some).collect();
    for (@i,@b) in @bytes.iter_mut().enumerate(){
      if !@alloc.init_mask().get(Size::from_bytes(@i+@range.start.bytes_usize())){*@b=None;}
    }
    let mut @ptrs=Vec::new();
    for (@offset,@prov) in @alloc.provenance().ptrs().iter()
      .filter(|@p| @p.0>=@range.start&&@p.0<=@range.end()){
        @ptrs.push((@offset.bytes_usize()-@range.start.bytes_usize(),@prov.alloc_id()));
    }
    @B::Allocation::new(@bytes,@ptrs,@alloc.align.bytes(),@alloc.mutability,@tables,@cx)`,h);
  // The borrowed slice and its mask are immutable for the duration of
  // this loop. Fuse the copy and mask, retaining offsets relative to start.
  return emit(a,`
    @alloc:Allocation,
    @range:AllocRange,
    @tables:Tables<@tcx,@B>,
    @cx:CompilerCtxt<@tcx,@B>,
):@B["Allocation"]{
    const @B=@cx.B;
    const $view=@alloc.inspect_with_uninit_and_ptr_outside_interpreter(
        @range.start.bytes_usize(),AllocRange.end(@range).bytes_usize(),
    );
    let @bytes:Vec<Option<u8>>=[];
    for(let @i=0;@i<$view.len();@i++){
        const @b=$view.at(@i);
        if(!@alloc.init_mask().get(Size.from_bytes(@i+@range.start.bytes_usize()))){
            @bytes.push(None);
        }else @bytes.push(Some(@b));
    }
    let @ptrs:[number,AllocId][]=[];
    for(let {${a.offset[0]==="offset"?"offset":"offset:@offset"},${a.prov[0]==="prov"?"prov":"prov:@prov"}} of @alloc.provenance().ptrs()){
        if(@offset.bytes()>=@range.start.bytes()&&@offset.bytes()<=AllocRange.end(@range).bytes()){
            @ptrs.push([@offset.bytes_usize()-@range.start.bytes_usize(),@prov.alloc_id()]);
        }
    }
    return @B.Allocation.new(@bytes,@ptrs,@alloc.align.bytes(),@alloc.mutability,@tables,@cx)`);
}

export function allocatorBridge(tokens:Row,get:()=>RecordIndex){
  if(!["write_scalar","alloc_range","from_internal","CompilerCtxt","AllocInit"].every(k=>tokens.includes(k)))return;
  const {d,notes,functions}=visitorSource(tokens,row=>{
    const functions:ReturnType<typeof lower>[]=[];
    for(let i=0;i<row.length;){
      const end=itemEnd(row,i);
      need(end>i,"allocator operation");
      functions.push(lower(row.slice(i,end)));
      i=end;
    }
    distinct([...scope,...functions.map(f=>f.name)]);
    return {a:{},functions};
  });
  const {api,mutability}=allocationInputs(get(),d);
  const imports=notes(0,"use")+`import {Size} from "@/rustc_abi/scalars";
import {Mutability} from "${mutability}";
import {AllocId,AllocInit,AllocRange,Allocation,ConstAllocation,Pointer,Scalar,alloc_range} from "${api}";
import {TyAndLayout,Ty,layout,CompilerCtxt,Tables,Bridge} from "${api}";
import {u8,u64,Option,Result,Vec,Ok,Err,None,Some} from "@rc2ts/compat";`;
  return [imports,...functions.map(f=>notes(0,"fn",f.name)+f.code),notes(0)].join("\n");
}
