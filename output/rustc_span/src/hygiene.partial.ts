export enum Transparency {
    Transparent,
    SemiOpaque,
    Opaque,
}

export function fallback(macro_rules: boolean): Transparency {
    return macro_rules ? Transparency.SemiOpaque : Transparency.Opaque;
}
