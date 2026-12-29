// Both query contexts pass the same interner-dependent upcast to
// Obligation.new. Check the interner and record the order of each cast.
export class Clause{
    constructor(readonly name:string){}
}
export class ClauseCast<C extends object>{
    context:C|null=null;
    constructor(private readonly state:{calls:string}){}
    upcast_from(from:Clause,cx:C){
        if(cx!==this.context)throw Error("wrong interner");
        this.state.calls+="u";
        return from.name;
    }
}
