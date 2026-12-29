import type {FunctionSignature} from "./llvm";

// LLVM's ValueRef for an external function has identity even before its
// linkage, visibility and DLL storage class are known. Replace its text in
// the same declaration set read by Module.render and the crate assembler.
export class FunctionDeclaration<L=unknown>{
    private readonly symbol:string;
    private readonly result:string;
    private readonly params:string;
    private readonly declarations:Set<string>;
    private text="";
    private visibility="";
    private storage="";
    private linkage="";
    private local="";
    constructor(declarations:Set<string>,name:string,sig:FunctionSignature<L>){
        if(!name||name.includes("\0"))throw SyntaxError("invalid LLVM function name");
        this.declarations=declarations;
        this.symbol='@"'+encodeURIComponent(name).replaceAll("%","\\")+'"';
        this.result=sig.result;
        this.params=sig.params.join(", ");
        this.update();
    }
    operand(){return this.symbol;}
    matches(sig:FunctionSignature<L>){return this.result===sig.result&&this.params===sig.params.join(", ");}
    private update(){
        const decl="declare "+this.linkage+this.local+this.visibility+this.storage+this.result+" "+this.symbol+"("+this.params+")";
        if(this.text===decl)return;
        if(this.text)this.declarations.delete(this.text);
        this.text=decl;
        this.declarations.add(decl);
    }
    set_external(){this.linkage="external ";this.update();}
    set_visibility(v:number){
        if(v!==0&&v!==1&&v!==2)throw RangeError("LLVM visibility");
        this.visibility=v===0?"":v===1?"hidden ":"protected ";
        this.update();
    }
    set_storage(s:number){
        if(s!==0&&s!==1&&s!==2)throw RangeError("LLVM DLL storage class");
        this.storage=s===0?"":s===1?"dllimport ":"dllexport ";
        this.update();
    }
    set_dso_local(local:boolean){
        this.local=local?"dso_local ":"";
        this.update();
    }
}
export function LLVMSetLinkage<L>(v:FunctionDeclaration<L>,linkage:number){
    // External linkage is the default for declare. Internal linkage
    // requires a definition and is not valid for these handles.
    if(linkage!==0)throw RangeError("expected LLVM external linkage");
    v.set_external();
}
export function LLVMSetVisibility<L>(v:FunctionDeclaration<L>,viz:number){v.set_visibility(viz);}
export function LLVMSetDLLStorageClass<L>(v:FunctionDeclaration<L>,s:number){v.set_storage(s);}
