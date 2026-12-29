// MIR fixtures share the projection and discriminant representation across
// passes. The payload is active only for its matching tag.
export class Projection<K extends string,F,I=undefined>{
    constructor(readonly kind:K,readonly Field:F,readonly Index:I){}
    is_indirect(){return this.kind==="Deref"||this.kind==="PhantomDeref";}
}
