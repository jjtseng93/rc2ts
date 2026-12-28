import {parse_version,is_builtin_attr,parse_single_integer,impl} from "../output/rustc_attr_parsing/src/attributes/util";
import {ArgKind, type ArgParser, type NameValueParser, LitKind, type Literal, type LimitInvalid} from "../output/rustc_attr_parsing/src/attributes/util.api";
import type {Span} from "../src/token-compat";

function check(value:boolean){if(!value)throw Error("attribute value");}
class Input {
    constructor(readonly lit:Literal|null){}
    span(){return {lo:7,hi:10};}
    as_lit(){return this.lit===null?null:{kind:this.lit};}
}
class Parser {
    attr_span={lo:2,hi:14};
    diagnostics:LimitInvalid[]=[];
    errors:Span[]=[];
    single:Input|null=null;
    text:string|null=null;
    expect_single_element_list(arg:ArgParser,span:Span){
        check(this.attr_span===span&&arg.tag===ArgKind.List);
        return this.single;
    }
    adcx(){return this;}
    expected_integer_literal(s:Span){this.errors.push(s);}
    expect_string_literal(nv:NameValueParser){check(nv.value_span.lo===6);return this.text;}
    emit_err(diag:LimitInvalid){this.diagnostics.push(diag);}
}
class Name {
    constructor(readonly id:string|null){}
    name(){return this.id;}
}
export function attribute_values(){
    const version=parse_version("1.102"),plus=parse_version("+1.02.65535");
    check(version?.minor===102&&version.patch===0&&plus?.patch===65535);
    for(const invalid of ["","1","1.2-","1.2.3.4","1.65536.0","1.2🦀","1.2.3-nightly"])check(parse_version(invalid)===null);
    check(is_builtin_attr(new Name("allow"))&&!is_builtin_attr(new Name("🦀"))&&!is_builtin_attr(new Name(null)));
    const cx=new Parser(),args={tag:ArgKind.List},nv={value_span:{lo:6,hi:13}};
    check(parse_single_integer(cx,args)===null);
    cx.single=new Input(null);
    check(parse_single_integer(cx,args)===null);
    cx.single=new Input({tag:LitKind.Bool,b:null,int:null,byte_sym:null});
    check(parse_single_integer(cx,args)===null&&cx.errors.length===2&&cx.errors[1].hi===10);
    cx.single=new Input({tag:LitKind.Int,b:null,byte_sym:null,int:{get(){return (1n<<128n)-1n;}}});
    check(Bun.deepEquals(parse_single_integer(cx,args),(1n<<128n)-1n,true));
    check(impl.parse_limit_int(cx,nv)===null&&cx.diagnostics.length===0);
    for(const v of ["+0","9007199254740993","18446744073709551615"]){
        cx.text=v;
        check(impl.parse_limit_int(cx,nv)?.v0===BigInt(v));
    }
    for(const v of ["","-1","🌍","18446744073709551616"]){
        cx.text=v;
        check(impl.parse_limit_int(cx,nv)===null);
    }
    check(cx.diagnostics.length===4&&cx.diagnostics[3].span===cx.attr_span&&cx.diagnostics[0].value_span===nv.value_span);
    return cx.diagnostics.map(d=>d.error_str);
}
if(import.meta.main)console.log(JSON.stringify(attribute_values()));
