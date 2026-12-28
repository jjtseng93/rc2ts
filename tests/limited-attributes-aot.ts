import {get_limits} from "../output/rustc_interface/src/limits";
import {Target,Limit,AstTarget,DUMMY_SP,DUMMY_NODE_ID,MoveSizeLimit,TypeLengthLimit,PatternComplexityLimit,RecursionLimit,sym,ShouldEmit} from "../output/rustc_interface/src/limits.api";
import {impl} from "../output/rustc_attr_parsing/src/interface.limited";
import type {Session,Attribute,Features} from "../output/rustc_attr_parsing/src/interface.inputs";
function check(ok:boolean){if(!ok)throw Error("limit mismatch");}

class Parsed<K extends number,V>{constructor(readonly tag:K,readonly v0:V){}}
class Payload{constructor(readonly tag:55|80|87|190,readonly v0:{limit:Limit}){}}
function value(k:typeof RecursionLimit|typeof MoveSizeLimit|typeof TypeLengthLimit|typeof PatternComplexityLimit,n:bigint):Attribute{
    return new Parsed(0,new Payload(k,{limit:Limit.new(n)}));
}
class Entry{
    constructor(readonly key:string,readonly value:Attribute){}
    has_any_name(names:readonly string[]){return names.some(n=>n===this.key);}
}
export function limited(){
    const opts={unstable_opts:{min_recursion_limit:100n,move_size_limit:64n}};
    const crate={lo:2,hi:3},lint={name:"test"};
    let buffered=0;
    const sess:Session={opts,psess:{dyn_buffer_lint_sess(selected,span,node,cb){
        check(selected===lint&&span===crate&&node===DUMMY_NODE_ID);
        check(cb(lint,span,sess)===crate);
        buffered++;
    }}};
    const features:Features={enabled(name){return name==="large_assignments";}};
    let reads=0;
    const parser=impl((p,attrs,target_span,ast_target,lower_span,emit)=>{
        reads++;
        check(p.sess===sess&&p.features===features&&p.attr_tools===null&&p.lint_tools===null);
        check(p.parse_filter!==null&&ast_target.v0===Target.Crate&&!p.should_emit.v0.also_emit_lints);
        check(target_span===DUMMY_SP&&lower_span(crate)===crate);
        emit({lint},crate,{v0:(_dcx,_level,_session)=>crate});
        const matches:Attribute[]=[];
        for(const a of attrs)if(p.parse_filter!(a)&&a instanceof Entry)matches.push(a.value);
        return matches;
    });
    const defaults=get_limits([],sess,features,parser);
    check(reads===0&&defaults.recursion_limit.v0===128n&&defaults.type_length_limit.v0===16777216n&&defaults.move_size_limit.v0===64n);
    check(defaults.pattern_complexity_limit.v0===Limit.unlimited().v0);
    const all=get_limits([
        new Entry("not_a_limit",value(RecursionLimit,999n)),
        new Entry(sym.recursion_limit,new Parsed(1,null)),
        new Entry(sym.recursion_limit,value(RecursionLimit,10n)),
        new Entry(sym.recursion_limit,value(RecursionLimit,400n)),
        new Entry(sym.pattern_complexity_limit,value(PatternComplexityLimit,34n)),
        new Entry(sym.move_size_limit,value(MoveSizeLimit,1n<<58n)),
        new Entry(sym.type_length_limit,value(TypeLengthLimit,0n)),
    ],sess,features,parser);
    check(all.move_size_limit.v0===1n<<58n&&all.recursion_limit.v0===100n&&all.pattern_complexity_limit.v0===34n);
    check(all.type_length_limit.v0===0n&&reads===1&&buffered===1);
    const empty=parser.parse_limited_all(sess,[],null,AstTarget.None(Target.Crate),DUMMY_SP,DUMMY_NODE_ID,null,
        ShouldEmit.EarlyFatal({also_emit_lints:false}),null,null);
    check(empty.length===0&&reads===1);
    return [all.recursion_limit.v0,all.move_size_limit.v0,all.type_length_limit.v0,all.pattern_complexity_limit.v0].join(",");
}
if(import.meta.main)console.log(limited());
