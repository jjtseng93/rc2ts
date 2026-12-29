import {Op,term,Blocks,Cfg,Data} from "./patch-blocks";
import {span,ty as bool} from "./mir-handles";
import {UnreachablePropagation} from "../output/rustc_mir_transform/src/unreachable_prop";
import {SwitchTargets,TerminatorKind as Kind,Place,type TyCtxt,type Ty,type Operand} from "../output/rustc_mir_transform/src/unreachable_prop.api";
import {BasicBlock,SourceInfo,Statement,StatementKind,LocalDecl,Local,TerminatorKind} from "../output/rustc_mir_transform/src/patch.inputs";

const bb=(n:number)=>BasicBlock.new(n);
const hi=(1n<<115n)+42n;
const cx={types:{bool},sess:{target:{pointer_width:64}}} as TyCtxt<unknown>;
const src=SourceInfo.outermost(span);
class Integer {
    constructor(private bits:bigint){}
    normalize(width:number){return new Integer(this.bits===0n?BigInt(width):this.bits);}
    bit_width(){return this;}
    unwrap(){if(this.bits===0n)throw Error("unresolved integer");return this.bits;}
}
const end=(kind:Kind<unknown>)=>new Data([Statement.new(src,StatementKind.Nop)],term(src,kind));
export function prune(mode:number,kind:ReturnType<Ty<unknown>["kind"]>={tag:"Uint",uint:new Integer(128n)}){
    const dead=TerminatorKind.Unreachable,live=TerminatorKind.Return;
    const dtype={kind:()=>kind} as Ty<unknown>;
    const discr:Operand<unknown>=new Op("Move",Place.from<unknown>(Local.new(1)),dtype);
    const targets=SwitchTargets.static_if(mode===0?hi:1n,bb(1),bb(3));
    targets.add_target(0n,bb(2));
    if(mode===4)targets.add_target(3n,bb(3));
    const rows=[end(Kind.SwitchInt({discr,targets})),end(Kind.goto(bb(4))),end(mode===2||mode===3?dead:live),
        end(mode===1||mode===2?dead:live),end(mode===5?live:dead)];
    const body=new Cfg(new Blocks(rows,[bb(0),bb(3),bb(2),bb(1),bb(4)]),[LocalDecl.new(bool,span),LocalDecl.new(dtype,span)]);
    new UnreachablePropagation<unknown>().run_pass(cx,body);
    return body;
}
export function report(){
    const out:string[]=[];
    for(let i=0;i<6;i++){
        const b=prune(i),row=b.at(bb(0));
        out.push(row.terminator.kind.tag+":"+row.statements.length+":"+b.local_decls.length);
    }
    return out.join("|");
}
