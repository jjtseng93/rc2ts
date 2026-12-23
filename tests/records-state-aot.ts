import {HexagonCallConv} from "../output/rustc_target/src/callconv/hexagon";
import type {Reg,ArgAbi} from "../output/rustc_target/src/callconv";
import type {CanonAbi} from "../output/rustc_abi/src/canon_abi.types";
import {CanonAbi as Abi} from "../output/rustc_abi/src/canon_abi.records.Target";
import {Size} from "../output/rustc_abi/src/lib.receivers";

const cx={data_layout():never { throw Error("unexpected data_layout call"); }};
const abi=Abi.C as unknown as CanonAbi;
function fresh(){
  return HexagonCallConv.new<unknown,never,typeof cx>(cx,abi,false);
}

// Every write below comes from one of the translated methods. Vary only
// the incoming argument layout, without reaching into private state.
function classify(unit:ReturnType<typeof fresh>,bytes:bigint,align=1n,kind="aggregate",ret=false){
  const events:string[]=[];
  const arg={
    layout:{
      size:Size.from_bytes(bytes),
      align:{bytes(){ events.push("a");return align; }},
      is_aggregate(){return kind!=="scalar";},
      is_sized(){return kind!=="unsized";},
      pass_indirectly_in_non_rustic_abis(context:typeof cx){
        if(context!==cx)throw Error("changed context");
        return kind==="indirect";
      }
    },
    cast_to(reg:Reg){events.push("r"+reg.size.bytes());},
    extend_integer_width_to(width:bigint){events.push("w"+width);},
    make_indirect(){events.push("p");},
    pass_by_stack_offset(pad:unknown){events.push(pad===null?"s":"invalid option");}
  } as unknown as ArgAbi<unknown,never>;
  if(ret)unit.compute_ret_abi(cx,arg);
  else unit.compute_arg_abi(cx,arg,false);
  return events.join("")||"-";
}
const first=fresh(),second=fresh();
for(const bytes of [1n,2n,3n,4n,5n,8n,9n,0xffff_ffff_ffff_ffffn]){
  console.log("ret",String(bytes),classify(first,bytes,1n,"aggregate",true));
}
for(const bytes of [3n,5n,3n,3n,3n,3n]){
  console.log("pair",String(bytes),classify(first,bytes));
}
console.log("stack",classify(first,3n,4n));
for(const kind of ["unsized","scalar","aggregate","indirect"]){
  console.log(kind,classify(second,16n,1n,kind));
}
for(let i=0;i<4;i++)console.log("scalar",classify(second,1n,1n,"scalar"));
console.log("last",classify(second,5n),classify(second,3n));
const third=fresh();
for(let i=0;i<7;i++)console.log("new",classify(third,3n));
