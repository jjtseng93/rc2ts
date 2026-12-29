import {clifDispatchInputs} from "./clif-dispatch-api";
import {bind,read,print} from "./choice-head";
import {visitorSource} from "./visitor-source";
import type {RecordIndex} from "./record-index";
import {groupEnd} from "./rust";
import {stringToken} from "./record-code";
import type {Row} from "./item-syntax";
import {need} from "./traversal-model";

function quoted(row:Row){
    const value=stringToken(row[0]);
    need(value!==undefined,"dispatch diagnostic");
    return JSON.stringify(value);
}

// Metadata loads have the same shape for every named slot. Compute the
// displacement at the target pointer width, including zero indices.
export function clifDispatch(tokens:Row,get:()=>RecordIndex){
    if(!["non_1zst_field","symbol_value","MemFlagsData","load_scalar_pair"].every(x=>tokens.includes(x)))return;
    const {a,d,notes,emit}=visitorSource(tokens,row=>({a:read(row,`
        pub(crate) fn @flags()->MemFlagsData{
            let mut @f=MemFlagsData::trusted();
            @f.set_readonly(true);
            @f
        }
        @@@rest
    `)}));
    const loads:string[]=[],fields=new Set<string>();
    const head=notes(0,"use"),doc=notes(0,"fn","flags"),first=notes(4,"f","."),second=notes(4,"f","}");
    let i=0;
    for(;;){
        const open=a.rest.indexOf("{",i);
        if(open<0)break;
        const end=groupEnd(a.rest,open);
        const load=bind(a.rest.slice(i,end),`
            pub(crate) fn @name(@fx:&mut FunctionCx<'_,'_,'_>,@vtable:Value)->Value{
                let @size=@fx.layout_of(@fx.tcx.types.usize).size.bytes() as usize;
                @fx.bcx.ins().load(@fx.pointer_type,@flags(),@vtable,(ty::@slot*@size)as i32,)
            }
        `,a);
        if(!load)break;
        i=end;
        fields.add(load.slot[0]);
        loads.push(notes(0,"fn",load.name[0])+print(load,`export function @name<tcx>(@fx: FunctionCx<tcx>, @vtable: Value): Value {
    const @size = @fx.layout_of(@fx.tcx.types.usize).size.bytes();
    return @fx.bcx.ins().load(
        @fx.pointer_type,
        @flags(),
        @vtable,
        i32(ty.@slot * @size),
    );
}`));
    }
    const p=read(a.rest.slice(i),`
        pub(crate) fn @method<'@l>(@fx:&mut FunctionCx<'_,'_,'@l>,mut @arg:CValue<'@l>,@idx:usize,)->(Pointer,Value){
            if let BackendRepr::Scalar(_)=@arg.layout().backend_repr{
                while !@arg.layout().ty.is_raw_ptr()&&!@arg.layout().ty.is_ref(){
                    let (@field,_)=@arg.layout().non_1zst_field(@fx).expect(@@err);
                    @arg=@arg.value_field(@fx,@field);
                }
            }
            let (@ptr,@table)=if let BackendRepr::ScalarPair{..}=@arg.layout().backend_repr{
                let (@ptr,@table)=@arg.load_scalar_pair(@fx);
                (Pointer::new(@ptr),@table)
            }else{
                let (@ptr,@table)=@arg.try_to_ptr().unwrap();
                (@ptr,@table.unwrap())
            };
            let @size=@fx.layout_of(@fx.tcx.types.usize).size.bytes();
            let @entry=@fx.bcx.ins().load(@fx.pointer_type,@flags(),@table,(@idx*@size as usize)as i32,);
            (@ptr,@entry)
        }
        pub(crate) fn @get<'@l>(@fx:&mut FunctionCx<'_,'_,'@l>,@ty:Ty<'@l>,@trait:Option<ty::ExistentialTraitRef<'@l>>,)->Value{
            let @data=@resolve(@fx.tcx,&mut @fx.constants_cx,@fx.module,@ty,@trait);
            let @local=@fx.module.declare_data_in_func(@data,@fx.bcx.func);
            if @fx.clif_comments.enabled(){@fx.add_comment(@local,@@label);}
            @fx.bcx.ins().symbol_value(@fx.pointer_type,@local)
        }
    `,a);
    const [op,prelude]=d.uses;
    need(d.uses.length===2&&!op.glob&&!op.vis&&op.path.join("::")==="crate::constant::"+p.resolve[0]&&
        op.local===p.resolve[0]&&prelude.glob&&!prelude.vis&&prelude.path.join("::")==="crate::prelude","invalid dispatch imports");
    const ctx=get();
    need(ctx.scope.prelude("Option")&&ctx.scope.primitive("usize")&&ctx.scope.primitive("i32"),"dispatch numeric types");
    const {constant,api}=clifDispatchInputs(ctx,p.resolve[0],fields);
    return emit`${head}import { ${print(p,"@resolve")} } from "${constant}";
import {Value,MemFlagsData,FunctionCx,CValue,Pointer,Ty,Option,ty,BackendRepr,ExistentialTraitRef,usize,i32,expect,unwrap,unwrapRef} from "${api}";

${doc}export function @flags(): MemFlagsData {
    const @f = MemFlagsData.trusted();
${first}    @f.set_readonly(true);
${second}    return @f;
}

${loads.join("\n\n")}

${notes(0,"fn",p.method[0])}${print(p,`export function @method<@l>(
    @fx: FunctionCx<@l>,
    @arg: CValue<@l>,
    @idx: usize,
): [Pointer, Value] {
    if (@arg.layout().backend_repr === BackendRepr.Scalar) {
        while (!@arg.layout().ty.is_raw_ptr() && !@arg.layout().ty.is_ref()) {
            const [@field] = expect(@arg.layout().non_1zst_field(@fx), `)}${quoted(p.err)}${print(p,`);
            @arg = @arg.value_field(@fx, @field);
        }
    }

    let @ptr: Pointer, @table: Value;
    if (@arg.layout().backend_repr === BackendRepr.ScalarPair) {
        const pair = @arg.load_scalar_pair(@fx);
        @ptr = Pointer.new(pair[0]);
        @table = pair[1];
    } else {
        const pair = unwrapRef(@arg.try_to_ptr());
        @ptr = pair.first;
        @table = unwrap(pair.second);
    }

    const @size = @fx.layout_of(@fx.tcx.types.usize).size.bytes();
    const @entry = @fx.bcx.ins().load(
        @fx.pointer_type,
        @flags(),
        @table,
        i32(@idx * @size),
    );
    return [@ptr, @entry];
}`)}

${notes(0,"fn",p.get[0])}${print(p,`export function @get<@l>(
    @fx: FunctionCx<@l>,
    @ty: Ty<@l>,
    @trait: Option<ExistentialTraitRef<@l>>,
): Value {
    const @data = @resolve(@fx.tcx, @fx.constants_cx, @fx.module, @ty, @trait);
    const @local = @fx.module.declare_data_in_func(@data, @fx.bcx.func);
    if (@fx.clif_comments.enabled()) {
        @fx.add_comment(@local, `)}${quoted(p.label)}${print(p,`);
    }
    return @fx.bcx.ins().symbol_value(@fx.pointer_type, @local);
}`)}
${notes(0)}`;
}
