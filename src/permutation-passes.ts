// Recognize permutations by the data flow from traversal to inverse,
// visitor and move. All struct and function identifiers are local captures.
import {implementationItems} from "./associated-impl-syntax";
import type {Row} from "./item-syntax";
import {permutationInputs} from "./permute-inputs";
import type {RecordIndex} from "./record-index";
import {typeName} from "./record-fields";
import {requireShape,type Capture} from "./record-repetitions";
import {need} from "./traversal-model";
import {substitute} from "./visitor-walker";

const reorder=`let @rpo:IndexVec<BasicBlock,BasicBlock>=@body.basic_blocks.reverse_postorder().iter().copied().collect();
    if @rpo.iter().is_sorted(){return;}
    let mut @updater=@blocks{map:@rpo.invert_bijective_mapping(),tcx};
    debug_assert_eq!(@updater.map[START_BLOCK],START_BLOCK);
    @updater.visit_body(@body);
    @permute(@body.basic_blocks.as_mut(),&@updater.map);`;
const fixed="for @local in (0..=@body.arg_count).map(Local::from_usize)";
const byUse=`let mut @finder=@collector{
        map:IndexVec::new(),seen:DenseBitSet::new_empty(@body.local_decls.len()),
    };
    ${fixed}{@finder.@track(@local);}
    for (@bb,@bbd) in @body.basic_blocks.iter_enumerated(){
        @finder.visit_basic_block_data(@bb,@bbd);
    }
    for @local in @body.local_decls.indices(){@finder.@track(@local);}
    if @finder.map.iter().is_sorted(){return;}
    let mut @updater=@locals{map:@finder.map.invert_bijective_mapping(),tcx};
    ${fixed}{debug_assert_eq!(@updater.map[@local],@local);}
    @updater.visit_body_preserves_cfg(@body);
    @permute(&mut @body.local_decls,&@updater.map);`;

export function permutationPasses(tokens:Row,get:()=>RecordIndex){
  if(!["invert_bijective_mapping","sort_by_key","MutVisitor","DenseBitSet"].every(t=>tokens.includes(t)))return;
  const plan=implementationItems(tokens,["struct","fn","impl"]);
  if(!plan||plan.items.map(i=>i.kind).join()!=="struct,impl,struct,impl,fn,struct,impl,struct,impl,impl,struct,impl")return;
  const {items}=plan,a:Capture=Object.create(null);
  const match=(i:number,pattern:string)=>requireShape(items[i].d.row,pattern,a);
  function pass(i:number,name:string,body:string){
    match(i,"pub(super) struct "+name+";");
    match(i+1,`impl<'@life> crate::MirPass<'@life> for ${name}{
      fn policy(&self,@ignored:&crate::PassCtx<'_>)->PassPolicy{PassPolicy::optional(false)}
      fn run_pass(&self,tcx:TyCtxt<'@life>,@body:&mut Body<'@life>){${body}}
    }`);
  }
  pass(0,"@order",reorder);pass(2,"@usage",byUse);
  match(4,`fn @permute<@I:rustc_index::Idx+Ord,@T>(@data:&mut IndexVec<@I,@T>,@mapping:&IndexSlice<@I,@I>){
    let mut @enumerated:Vec<_>=std::mem::take(@data).into_iter_enumerated().collect();
    @enumerated.sort_by_key(|@p|@mapping[@p.0]);
    *@data=@enumerated.into_iter().map(|@p|@p.1).collect();
  }`);
  function mutator(i:number,name:string,index:string,callback:string){
    match(i,`struct ${name}<'@life>{map:IndexVec<${index},${index}>,tcx:TyCtxt<'@life>,}`);
    match(i+1,`impl<'@life> MutVisitor<'@life> for ${name}<'@life>{
      fn tcx(&self)->TyCtxt<'@life>{self.tcx}
      ${callback}
    }`);
  }
  mutator(5,"@blocks","BasicBlock",`fn visit_terminator(&mut self,@term:&mut Terminator<'@life>,@loc:Location){
      @term.successors_mut(|@succ|*@succ=self.map[*@succ]);
  }`);
  match(7,"struct @collector{map:IndexVec<Local,Local>,seen:DenseBitSet<Local>,}");
  match(8,`impl @collector{fn @track(&mut self,@l:Local){
      if self.seen.insert(@l){self.map.push(@l);}
  }}`);
  match(9,`impl<'@life> Visitor<'@life> for @collector{
    fn visit_local(&mut self,@l:Local,@context:PlaceContext,@loc:Location){
        if @context.is_use(){self.@track(@l);}
    }
  }`);
  mutator(10,"@locals","Local","fn visit_local(&mut self,@l:&mut Local,_:PlaceContext,_:Location){*@l=self.map[*@l];}");
  const seen=new Set("self this tcx _tcx map seen crate std debug_assert_eq rustc_index Rows DenseBitSet usize IndexVec IndexSlice MutVisitor LocalVisitor PlaceContext Visitor is_use BasicBlock Body TyCtxt Local START_BLOCK Location Terminator PassPolicy _ __".split(" "));
  for(const [k,id] of Object.entries(a)){
    if(k==="life"||k==="mapping")continue;
    need(!seen.has(id)&&typeName(id)===id,"invalid permutation binding "+id);
    seen.add(id);
  }
  need(![a.data,a.enumerated,a.p,"std","this"].includes(a.mapping)&&typeName(a.mapping)===a.mapping,"invalid map");
  const {api,root,edit,keep,walk}=permutationInputs(get(),plan.groups.flat(),[items[1].d,items[3].d]);
  const emit=(code:string)=>substitute(code,a);
  const notes=(i:number,level=0,t?:string)=>{
    const item=items[i],off=t?item.d.row.indexOf(t):0;
    need(off>=0,"missing permutation anchor");
    return plan.notes(item.at+off+1).map(c=>" ".repeat(level)+c+"\n").join("");
  };
  function header(name:string){
    return emit(`export class ${name}<@life> extends crate.MirPass<@life,Body<@life>> {
    readonly type_name = "${name}";

    policy(@ignored:crate.PassCtx<unknown>):PassPolicy {
        return PassPolicy.optional(false)
    }

    run_pass(tcx:TyCtxt<@life>, @body:Body<@life>) {`);
  }
  const fixed=emit("for (let @local of usize.inclusive(0,@body.arg_count).map(Local.from_usize)) {");
  const lines=[plan.notes(items[0].at).join("\n")];
  lines.push(`import { DenseBitSet, IndexSlice, IndexVec, debug_assert_eq, usize, std, rustc_index, Rows, BasicBlock, Body, TyCtxt, Local, START_BLOCK, Location, Terminator } from "${api}";
import { MutVisitor } from "${edit}";
import { PlaceContext, Visitor, is_use } from "${walk}";
import { MutVisitor as LocalVisitor } from "${keep}";
import * as crate from "${root}";
import { PassPolicy } from "${root}";
`);
  lines.push(notes(0)+header("@order"),emit(`        let @rpo:IndexVec<BasicBlock,BasicBlock> = IndexVec.from(@body.basic_blocks.reverse_postorder()).iter().copied().collect();
        if (@rpo.iter().is_sorted()) {
            return;
        }
        let @updater = new @blocks(@rpo.invert_bijective_mapping(), tcx);
        debug_assert_eq(@updater.map.at(START_BLOCK), START_BLOCK);
        @updater.visit_body(@body);
        @permute(@body.basic_blocks.as_mut(), @updater.map);
    }
}
`));
  lines.push(notes(2)+header("@usage"),emit(`        let @finder = new @collector<@life>(IndexVec.new(), DenseBitSet.new_empty(@body.local_decls.len()));`),
    notes(3,8,"arg_count")+"        "+fixed,emit(`            @finder.@track(@local);
        }
        for (let {index:@bb,value:@bbd} of @body.basic_blocks.iter_enumerated()) {
            @finder.visit_basic_block_data(@bb,@bbd);
        }`),
    notes(3,8,"indices")+emit(`        for (let @local of @body.local_decls.indices()) {
            @finder.@track(@local);
        }
        if (@finder.map.iter().is_sorted()) {
            return;
        }
        let @updater = new @locals(@finder.map.invert_bijective_mapping(), tcx);
        ${fixed}
            debug_assert_eq(@updater.map.at(@local), @local);
        }
        @updater.visit_body_preserves_cfg(@body);
        @permute(@body.local_decls, @updater.map);
    }
}
`));
  lines.push(notes(4)+emit("function @permute<@I extends rustc_index.Idx, @T>(@data:Rows<@I,@T>, @mapping:IndexSlice<@I,@I>) {"),
    notes(4,4,"let")+emit(`    let @enumerated = std.mem.take(@data).into_iter_enumerated().collect();
    @enumerated.sort_by_key(@p => @mapping.at(@p[0]));
    @data.set(@enumerated.into_iter().map(@p => @p[1]).collect());
}
`));
  function update(name:string,trait:string,index:string,body:string){
    return emit(`class ${name}<@life> extends ${trait}<@life> {
    constructor(public map:IndexSlice<${index},${index}>, public _tcx:TyCtxt<@life>) { super(); }
    tcx():TyCtxt<@life> {
        return this._tcx
    }
    ${body}
}
`);
  }
  lines.push(notes(5)+update("@blocks","MutVisitor","BasicBlock",`visit_terminator(@term:Terminator<@life>, @loc:Location) {
        @term.successors_mut(@succ => @succ.value = this.map.at(@succ.value));
    }`));
  lines.push(notes(7)+emit(`class @collector<@life> extends Visitor<@life> {
    constructor(public map:IndexVec<Local,Local>, public seen:DenseBitSet<Local>) { super(); }
    @track(@l:Local) {
        if (this.seen.insert(@l)) {
            this.map.push(@l);
        }
    }
    visit_local(@l:Local, @context:PlaceContext, @loc:Location) {`),
    notes(9,8,"if")+emit(`        if (is_use(@context)) {
            this.@track(@l);
        }
    }
}
`));
  lines.push(notes(10)+update("@locals","LocalVisitor","Local",`visit_local(@l:Local, _:PlaceContext, __:Location) {
        return this.map.at(@l)
    }`),...plan.notes(Infinity));
  return lines.join("\n").trim()+"\n";
}
