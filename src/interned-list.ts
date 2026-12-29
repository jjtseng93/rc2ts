// Shared typed view of immutable slices. All zero-length lists have
// the same identity, independent of their erased element type.
export class InternedList<T>{
    constructor(readonly skel:readonly T[]){}
    static empty(){return EMPTY}
    len(){return this.skel.length}
    as_slice(){return this.skel}
}
const EMPTY=new InternedList<never>(Object.freeze([] as const))
