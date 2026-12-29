import {read} from "./choice-head";
import {parts} from "./fragment";
import {intervalInputs} from "./interval-inputs";
import {stringToken} from "./record-code";
import type {RecordIndex} from "./record-index";
import type {Row} from "./item-syntax";
import {need} from "./traversal-model";
import {visitorSource} from "./visitor-source";

export function profileCallbacks(tokens:Row,get:()=>RecordIndex){
    if(!["CStr","TimingGuard","StringComponent","SEPARATOR_BYTE","trim_matches"].every(t=>tokens.includes(t)))return;
    const {a,d,emit,notes}=visitorSource(tokens,row=>({a:read(row,`
        fn @label(@prof:&SelfProfiler,@pass:&str,@ir:&str)->EventId {
            let @pass=@prof.get_or_alloc_cached_string(@pass);
            let mut @parts=vec![StringComponent::Ref(@pass)];
            let @chars:&[_]=&[@@@set];
            let @trimmed=@ir.trim_matches(@chars);
            for @part in @trimmed.split(@@splitter){
                let @symbol=rustc_demangle::demangle(@part).to_string();
                let @ir=@prof.get_or_alloc_cached_string(@symbol);
                @parts.push(StringComponent::Value(SEPARATOR_BYTE));
                @parts.push(StringComponent::Ref(@ir));
            }
            EventId::from_label(@prof.alloc_string(@parts.as_slice()))
        }
        pub(crate) struct @record<'@life>{
            @owner:Arc<SelfProfiler>, @stack:Vec<TimingGuard<'@life>>, @kind:StringId,
        }
        impl<'@life> @record<'@life>{
            pub(crate) fn new(@owner:Arc<SelfProfiler>)->Self{
                let @kind=@owner.alloc_string(@@title);
                Self { @owner, @stack: Vec::default(), @kind }
            }
            fn @push(&'@life mut self,@name:&str,@desc:&str){
                let @event=@label(&self.@owner,@name,@desc);
                self.@stack.push(TimingGuard::start(&self.@owner,self.@kind,@event));
            }
            fn @pop(&mut self){self.@stack.pop();}
        }
        pub(crate) unsafe extern "C" fn @before(@obj:*mut c_void,@p:*const c_char,@q:*const c_char,){
            unsafe {
                let @obj=&mut *(@obj as *mut @record<'_>);
                let @p=CStr::from_ptr(@p).to_str().expect(@@why1);
                let @q=CStr::from_ptr(@q).to_str().expect(@@why2);
                @obj.@push(@p,@q);
            }
        }
        pub(crate) unsafe extern "C" fn @after(@end:*mut c_void){
            let @end=unsafe {&mut *(@end as *mut @record<'_>)};
            @end.@pop();
        }
    `)}));
    const expected=new Set(["CStr","c_void","c_char","Arc","SEPARATOR_BYTE","EventId","StringComponent","StringId","SelfProfiler","TimingGuard"]);
    for(const u of d.uses)need(!u.vis&&!u.glob&&u.path.at(-1)===u.local&&expected.delete(u.local),"bad profiler import");
    const ctx=get(),s=ctx.scope;
    need(!expected.size&&s.prelude("Vec")&&s.prelude("vec")&&!s.macro(["vec"])&&s.primitive("str"),"invalid profiler prelude");
    const string=(t:Row)=>{
        const value=stringToken(t[0]);need(value!==undefined,"expected string");
        return JSON.stringify(value);
    };
    const chars=parts(a.set).map(row=>{
        need(row.length===1&&/^'[^'\\]'$/u.test(row[0]),"expected scalar");
        return JSON.stringify(row[0].slice(1,-1));
    });
    const api=intervalInputs(ctx);
    return emit`${notes(0,"fn","label")}import { CStr, c_void, CStrPtr, Arc, EventId, StringComponent, StringId, SEPARATOR_BYTE, SelfProfiler, TimingGuard, Vec, str, trim_matches, Lib } from "${api}";

function @label(@prof: SelfProfiler, @pass: str, @ir: str, rustc_demangle: Lib): EventId {
    const @pass${"_id"} = @prof.get_or_alloc_cached_string(@pass);
    const @parts = [StringComponent.Ref(@pass${"_id"})];
${notes(4,"let","chars")}    const @chars = [${chars.join(", ")}];
    const @trimmed = trim_matches(@ir, @chars);
    for (const @part of @trimmed.split(${string(a.splitter)})) {
        const @symbol = rustc_demangle.demangle(@part).to_string();
        const @ir = @prof.get_or_alloc_cached_string(@symbol);
        @parts.push(StringComponent.Value(SEPARATOR_BYTE));
        @parts.push(StringComponent.Ref(@ir));
    }
    return EventId.from_label(@prof.alloc_string(@parts));
}

${notes(0,"struct","record")}export class @record {
    private @stack = Vec.default<TimingGuard>();
    private @kind: StringId;
    constructor(readonly @owner: Arc<SelfProfiler>, readonly lib: Lib) {
        this.@kind = @owner.alloc_string(${string(a.title)});
    }

${notes(4,"fn","push")}    @push(@name: str, @desc: str) {
        const @event = @label(this.@owner, @name, @desc, this.lib);
        this.@stack.push(TimingGuard.start(this.@owner, this.@kind, @event));
    }

${notes(4,"fn","pop")}    @pop() {
        this.@stack.pop()?.[Symbol.dispose]();
    }

    [Symbol.dispose]() { this.@stack[Symbol.dispose](); }
}

${notes(0,"fn","before")}export function @before(@obj: c_void<@record>, @p: CStrPtr, @q: CStrPtr) {
    const @p${"_str"} = CStr.from_ptr(@p).to_str().expect(${string(a.why1)});
    const @q${"_str"} = CStr.from_ptr(@q).to_str().expect(${string(a.why2)});
    @obj.@push(@p${"_str"}, @q${"_str"});
}

${notes(0,"fn","after")}export function @after(@end: c_void<@record>) {
    @end.@pop();
}
${notes(0)}`;
}
