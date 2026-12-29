import {inside,print,read} from "./choice-head";
import {parts} from "./fragment";
import type {Row} from "./item-syntax";
import type {RecordIndex} from "./record-index";
import {readerInputs} from "./reader-inputs";
import {stringToken} from "./record-code";
import {itemEnd} from "./rust";
import {need} from "./traversal-model";
import {visitorSource} from "./visitor-source";

function bytePrefix(tokens:Row){
    return "["+parts(inside(tokens,"[")).map(row=>{
        const byte=row[0];
        need(row.length===1,"compound byte");
        if(/^b'[ -~]'$/.test(byte))return byte.charCodeAt(2).toString();
        need(/^(?:0x[0-9a-fA-F]{1,2}|0|[1-9]\d{0,2})$/.test(byte)&&Number(byte)<=255,"bad byte");
        return byte;
    }).join(", ")+"]";
}

// Lower the static callback table once per linked set of external providers.
// The borrowed fn and the owned error travel through disjoint typed handles.
export function foreignReader(tokens:Row,get:()=>RecordIndex){
    if(!["ObjectReader","FnMut","ArchiveBuilderBuilder","to_string_lossy","starts_with"].every(t=>tokens.includes(t)))return;
    const {a,d,emit,notes}=visitorSource(tokens,row=>({a:read(row,`
        pub(crate) struct @factory;
        impl ArchiveBuilderBuilder for @factory {
            fn new_archive_builder<'@life>(&self,@sess:&'@life Session)->Box<dyn ArchiveBuilder+'@life>{
                Box::new(ArArchiveBuilder::new(@sess,&@table))
            }
        }
        static @table:ObjectReader=ObjectReader {
            get_symbols:@symbols,
            is_64_bit_object_file:@wide,
            is_ec_object_file:@ec,
            is_any_arm64_coff:@arm,
            get_xcoff_member_alignment:DEFAULT_OBJECT_READER.get_xcoff_member_alignment,
        };
        #[deny(unsafe_op_in_unsafe_fn)]
        fn @symbols(@buf:&[u8],@f:&mut dyn FnMut(&[u8])->io::Result<()>,)->io::Result<bool>{
            let mut @state=Box::new(@f);
            let @err=unsafe {
                llvm::@walk(@buf.as_ptr(),@buf.len(),(&raw mut *@state) as *mut c_void,@callback,@error_callback,)
            };
            if @err.is_null(){return Ok(true);}
            else {
                let @error=unsafe{*Box::from_raw(@err as *mut io::Error)};
                if @buf.starts_with(&@@one)||@buf.starts_with(&@@two){
                    eprintln!(@@warning,@error);
                    return Ok(true);
                } else {return Err(@error);}
            }
            unsafe extern "C" fn @callback(@data:*mut c_void,@symbol:*const c_char)->*mut c_void {
                let @consumer=unsafe{&mut *(@data as *mut &mut dyn FnMut(&[u8])->io::Result<()>)};
                match @consumer(unsafe{CStr::from_ptr(@symbol)}.to_bytes()){
                    Ok(())=>std::ptr::null_mut(),
                    Err(@reason)=>Box::into_raw(Box::new(@reason) as Box<io::Error>) as *mut c_void,
                }
            }
            unsafe extern "C" fn @error_callback(@text:*const c_char)->*mut c_void {
                let @text=unsafe{CStr::from_ptr(@text)};
                Box::into_raw(Box::new(io::Error::other(format!(@@pattern,@text.to_string_lossy())))) as *mut c_void
            }
        }
        @@@predicates
    `)}));
    const ctx=get(),s=ctx.scope;
    const inputs=new Set(["CStr","c_char","c_void","io","ArArchiveBuilder","ArchiveBuilder","ArchiveBuilderBuilder",
        "ObjectReader","DEFAULT_OBJECT_READER","Session","llvm"]);
    for(const u of d.uses)need(!u.vis&&!u.glob&&u.path.at(-1)===u.local&&inputs.delete(u.local),"unknown reader import");
    need(!inputs.size&&d.uses.some(u=>u.path.join("::")==="std::io")&&
        ["u8","bool"].every(k=>s.primitive(k))&&["Ok","Err","Box","FnMut","format","eprintln"].every(k=>s.prelude(k))&&
        !s.macro(["format"])&&!s.macro(["eprintln"]),"archive prelude");
    const warning=stringToken(a.warning[0]),pattern=stringToken(a.pattern[0]);
    need(warning&&/^[^{}]*\{\}[^{}]*$/.test(warning)&&pattern&&/^[^{}]*\{\}$/.test(pattern),"unsupported error format");
    const keys=new Set([a.wide[0],a.ec[0],a.arm[0]]);
    const checks:string[]=[],functions:string[]=[];
    for(let i=0,end=0;i<a.predicates.length;i=end){
        end=itemEnd(a.predicates,i);
        need(end>i,"invalid predicate");
        const p=read(a.predicates.slice(i,end),"fn @test(@bytes:&[u8])->bool {unsafe{llvm::@entry(@bytes.as_ptr(),@bytes.len())}}");
        need(keys.delete(p.test[0]),"unexpected reader predicate");
        checks.push(p.entry[0]);
        functions.push(print(p,`    function @test(@bytes: Slice<u8>): bool {
        return llvm.@entry(@bytes.as_ptr(), @bytes.len());
    }`));
    }
    need(!keys.size&&checks.length===3,"incomplete reader table");
    const api=readerInputs(ctx,a.walk[0],checks);
    return emit`${notes(0,"use")}import { CStr, c_char, c_void, io, ArArchiveBuilder, ArchiveBuilderBuilder, ObjectReader, Default, llvm, Box, Ok, Err, FnMut, Slice, eprintln, u8, bool, $mut, $const } from "${api}";

export function link<S, B>(llvm: llvm, ArArchiveBuilder: ArArchiveBuilder<S, B>, DEFAULT_OBJECT_READER: Default) {
${notes(4,"struct","factory")}    class @factory implements ArchiveBuilderBuilder<S, B> {
        new_archive_builder = (@sess: S): Box<B> => {
${notes(12,"Box","::","new")}            return Box.new(ArArchiveBuilder.new(@sess, @table));
        }
    }

${notes(4,"static","table")}    const @table: ObjectReader = {
        get_symbols: @symbols,
        is_64_bit_object_file: @wide,
        is_ec_object_file: @ec,
        is_any_arm64_coff: @arm,
        get_xcoff_member_alignment: DEFAULT_OBJECT_READER.get_xcoff_member_alignment,
    };

${notes(4,"fn","symbols")}    function @symbols(@buf: Slice<u8>, @f: FnMut<Slice<u8>, io.Result<void>>): io.Result<bool> {
        const @state = Box.new(@f);
        const @err = llvm.@walk(@buf.as_ptr(), @buf.len(), @state, @callback, @error_callback);
        if (@err === null) {
            return Ok(true);
        } else {
            const @error = Box.from_raw(@err);
${notes(12,"if","buf")}            if (@buf.starts_with(${bytePrefix(a.one)}) || @buf.starts_with(${bytePrefix(a.two)})) {
${notes(16,"eprintln")}                eprintln(${JSON.stringify(warning)}, @error);
                return Ok(true);
            } else {
                return Err(@error);
            }
        }

        function @callback(@data: c_void<FnMut<Slice<u8>, io.Result<void>>>, @symbol: $const<c_char>): $mut<c_void<io.Error>> {
            const @consumer = @data;
            const result = @consumer(CStr.from_ptr(@symbol).to_bytes());
            return result.ok ? null : Box.into_raw(Box.new(result.error));
        }

        function @error_callback(@text: $const<c_char>): $mut<c_void<io.Error>> {
            const @text${"_str"} = CStr.from_ptr(@text);
            return Box.into_raw(Box.new(io.Error.other(${JSON.stringify(pattern.slice(0,-2))} + @text${"_str"}.to_string_lossy())));
        }
    }

${functions.join("\n\n")}

    return new @factory();
}
${notes(0)}`;
}
