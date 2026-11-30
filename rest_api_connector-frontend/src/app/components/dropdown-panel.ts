/**
 * ur-dropdown appends its menu to the first `.ur-dropdown-panel-container` in the document.
 * The sidebar keeps one so its own menu stays inside the sidebar, and that box is first.
 * A menu parked there is clipped when the dropdown lives in the program tree or in a dialog.
 */

/** The panel on the page. A menu drawn in the sidebar or in a program row is clipped. */
export function pageDropdownPanel(): HTMLElement {
    const containers = document.querySelectorAll('.ur-dropdown-panel-container');
    for (let index = 0; index < containers.length; index += 1) {
        const node = containers.item(index);
        if (node instanceof HTMLElement && node.parentElement === document.body) {
            return node;
        }
    }
    const created = document.createElement('div');
    created.className = 'ur-dropdown-panel-container';
    document.body.appendChild(created);
    return created;
}

/**
 * Build a capture-phase `pointerdown` listener for a component's dropdowns.
 * For the open that follows a press inside `host`, only the page panel keeps the container class.
 * The other panels get it back on the next frame.
 */
export function claimPageDropdownPanel(host: () => HTMLElement): (event: Event) => void {
    return (event: Event): void => {
        const element = host();
        const target = event.target;
        const path = typeof event.composedPath === 'function' ? event.composedPath() : [];
        const inside = path.includes(element) || (target instanceof Node && element.contains(target));
        if (!inside) {
            return;
        }
        const page = pageDropdownPanel();
        page.style.setProperty('--dropdown-layer', 'var(--layer-dropdown)');
        const parked: HTMLElement[] = [];
        document.querySelectorAll('.ur-dropdown-panel-container').forEach((node) => {
            if (node !== page && node instanceof HTMLElement) {
                node.classList.remove('ur-dropdown-panel-container');
                parked.push(node);
            }
        });
        requestAnimationFrame(() => {
            for (const node of parked) {
                if (node.isConnected) {
                    node.classList.add('ur-dropdown-panel-container');
                }
            }
        });
    };
}
