import {ReorderBasicBlocks,ReorderLocals} from "../output/rustc_mir_transform/src/prettify";
import {Local,Rows,type TyCtxt,type Body} from "../output/rustc_mir_transform/src/prettify.api";
import {BasicBlocks} from "../output/rustc_middle/src/mir/basic_blocks";
import {Iterator} from "../output/rustc_middle/src/mir/basic_blocks.graph";
import {type BasicBlock,type PlaceElem,type Statement,type StmtDebugInfo,type TerminatorKind,SourceInfo,RETURN_PLACE} from "../output/rustc_middle/src/mir/mod.walk";
import {OwnedVec} from "../src/collections";
import {ty,span} from "./mir-handles";
const source_info=SourceInfo.outermost(span);
const key=(i:number)=>i as BasicBlock;
class Goto {
    readonly tag="Goto" as const;
    loop_hint_attrs=[];
    constructor(public target:BasicBlock){}
}
class Term {
    source_info=source_info;
    kind:TerminatorKind<unknown>;
    constructor(next?:number){
        this.kind=next===undefined?{tag:"Return"}:new Goto(key(next));
    }
    successors(){return new Iterator<number>(this.kind instanceof Goto?[this.kind.target]:[]);}
    successors_mut(f:(edge:{value:BasicBlock})=>void){
        if(this.kind instanceof Goto){
            const edge={value:this.kind.target};
            f(edge);
            this.kind.target=edge.value;
        }
    }
}
class Block {
    constructor(readonly terminator:Term,public statements:Statement<unknown>[]=[],
        public after_last_stmt_debuginfos:StmtDebugInfo<unknown>[]=[],public is_cleanup=false){}
    mono_successors(){return this.terminator.successors();}
}
// Return a view keeping all mutable arrays and terminators by reference.
class BlockRows extends Rows<BasicBlock,Block>{
    at(i:BasicBlock){
        const data=super.at(i);
        if(!(data instanceof Block))throw TypeError("not a block");
        return new Block(data.terminator,data.statements,data.after_last_stmt_debuginfos,data.is_cleanup);
    }
    iter_enumerated(){
        const entries:{index:BasicBlock,value:Block}[]=[];
        for(let i=0;i<this.len();i++)entries.push({index:key(i),value:this.at(key(i))});
        return entries;
    }
}
class Graph{
    rows:Rows<BasicBlock,Block>;
    inner:BasicBlocks<unknown>;
    constructor(blocks:Block[]){
        this.rows=new BlockRows(blocks);
        this.inner=BasicBlocks.new(this.rows);
    }
    reverse_postorder(){return this.inner.reverse_postorder() as BasicBlock[];}
    as_mut(){this.inner.as_mut();return this.rows;}
    as_mut_preserves_cfg(){this.inner.as_mut_preserves_cfg();return this.rows;}
    iter_enumerated(){return this.rows.iter_enumerated();}
}
class Context{
    copies=0;
    mk_place_elems(elems:readonly PlaceElem<unknown>[]){
        this.copies++;
        return Array.from(elems);
    }
}
const tcx=new Context();
const one=Local.from_usize(1),two=Local.from_usize(2),three=Local.from_usize(3);
const original:PlaceElem<unknown>[]=[{kind:"Index",Index:two}];
const place={local:three,projection:original};
const live:Statement<unknown>={kind:{kind:"StorageLive",StorageLive:two},source_info,debuginfos:[]};
const read:Statement<unknown>={kind:{kind:"PlaceMention",PlaceMention:place},source_info,debuginfos:[]};
const entry=new Block(new Term(2),[live,read]),exit=new Block(new Term()),mid=new Block(new Term(1));
const basic_blocks=new Graph([entry,exit,mid]);
const decls=Array.from({length:5},()=>({source_info,ty,user_ty:null}));
const body:Body<unknown>={basic_blocks,span,arg_count:1,source_scopes:[],local_decls:new Rows(decls),
    coroutine:null,user_type_annotations:[{span,inferred_ty:ty}],required_consts:null,var_debug_info:OwnedVec.new(),
    return_ty(){const decl=this.local_decls.at(RETURN_PLACE); if(!("ty" in decl))throw Error("decl");return decl.ty;}};
const locals=new ReorderLocals(),blocks=new ReorderBasicBlocks();
const cache=basic_blocks.reverse_postorder();
if(cache.join(",")!=="0,2,1")throw Error("order");
const cx=tcx as TyCtxt<unknown> & Context;
blocks.run_pass(cx,body);
const updated=basic_blocks.reverse_postorder();
if(cache===updated||updated.join(",")!=="0,1,2"||basic_blocks.rows.at(key(1)).terminator!==mid.terminator)throw Error("remap");
locals.run_pass(cx,body);
if(updated!==basic_blocks.reverse_postorder()||body.local_decls.at(one)!==decls[1]||body.local_decls.at(two)!==decls[3]||
    body.local_decls.at(three)!==decls[2]||tcx.copies!==1||place.local!==two||place.projection===original||
    place.projection[0].kind!=="Index"||place.projection[0].Index!==three||original[0].kind!=="Index"||original[0].Index!==two||
    !("StorageLive" in live.kind)||live.kind.kind!=="StorageLive"||live.kind.StorageLive!==three)throw Error("locals");
blocks.run_pass(cx,body);
locals.run_pass(cx,body);
if(tcx.copies!==1||updated!==basic_blocks.reverse_postorder())throw Error("idempotence");
console.log("remapped");
