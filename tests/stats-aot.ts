import {CodeStats,DataTypeKind,SizeKind,FieldKind} from "../output/rustc_session/src/code_stats";
import {Align,Size} from "../output/rustc_abi/src/lib.receivers";
const stats=new CodeStats();
for(const name of ["🌍","🦀","🌍"])stats.record_type_size(DataTypeKind.Enum,name,Align.ONE,Size.from_bytes(16n),false,Size.from_bytes(1n),[
    {name:"測試",kind:SizeKind.Exact,size:8n,align:4n,fields:[
        {name:"x",kind:FieldKind.AdtField,offset:4n,size:4n,align:4n,type_name:"u32"},
        {name:"y",kind:FieldKind.Upvar,offset:4n,size:0n,align:1n,type_name:null},
    ]},{name:null,kind:SizeKind.Min,size:12n,align:4n,fields:[]},
]);
stats.print_type_sizes();
