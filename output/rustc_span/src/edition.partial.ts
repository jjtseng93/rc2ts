export enum Edition {
    Edition2015,
    Edition2018,
    Edition2021,
    Edition2024,
    EditionFuture,
}

export const ALL_EDITIONS: readonly Edition[] = [Edition.Edition2015, Edition.Edition2018, Edition.Edition2021, Edition.Edition2024, Edition.EditionFuture, ];
export const EDITION_NAME_LIST: string = "<2015|2018|2021|2024|future>";
export const EDITION_NAME_LIST_STABLE: string = "<2015|2018|2021|2024>";
export const DEFAULT_EDITION: Edition = Edition.Edition2015;
export const LATEST_STABLE_EDITION: Edition = Edition.Edition2024;

export function is_rust_2015(self: Edition): boolean {
    return self === Edition.Edition2015;
}

export function at_least_rust_2018(self: Edition): boolean {
    return self >= Edition.Edition2018;
}

export function at_least_rust_2021(self: Edition): boolean {
    return self >= Edition.Edition2021;
}

export function at_least_rust_2024(self: Edition): boolean {
    return self >= Edition.Edition2024;
}

export function at_least_edition_future(self: Edition): boolean {
    return self >= Edition.EditionFuture;
}
