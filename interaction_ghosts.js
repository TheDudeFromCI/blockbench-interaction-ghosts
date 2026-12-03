/* Interaction Ghosts 1.1.0 — MIT License. No dependencies or network access. */
(function () {
    'use strict';
    const ID = 'interaction_ghosts';
    const configs = new WeakMap();
    const ghosts = new Map();
    const listeners = [];
    let enabled = true, busy = false, disposed = false, owner = null;
    let configureAction, toggleAction, refreshAction, dialog;
    const finite = (value, fallback = 0) => Number.isFinite(Number(value)) ? Number(value) : fallback;
    const vector = (value, fallback) => [0, 1, 2].map(i => finite(value?.[i], fallback));
    const label = project => project.name || project.model_identifier || 'Untitled';
    const sources = () => ModelProject.all.filter(p => p !== Project && p.model_3d && !p.format?.image_editor);

    function configFor(project) {
        let config = configs.get(project);
        if (!config) {
            config = {showInEditAndPaint: false, references: new Map()};
            configs.set(project, config);
        }
        return config;
    }
    function settingsFor(project, source) {
        const config = configFor(project).references;
        if (!config.has(source.uuid)) config.set(source.uuid, {
            visible: true, opacity: 0.35, textured: true, xray: false,
            position: [0, 0, 0], rotation: [0, 0, 0], scale: 1,
            animation: 'auto', offset: 0, end: 'native'
        });
        return config.get(source.uuid);
    }
    function destroy(ghost) {
        ghost.root.removeFromParent();
        ghost.materials.forEach(m => m.dispose());
        ghost.geometries.forEach(g => g.dispose());
    }
    function clear() {
        ghosts.forEach(destroy);
        ghosts.clear();
    }
    function materialFor(original, config, materials) {
        let material;
        if (!config.textured) {
            material = new THREE.MeshBasicMaterial({color: 0x7fcee8, side: THREE.DoubleSide});
            material.visible = original.visible;
        } else {
            material = original.clone();
            // ShaderMaterial ignores Material.opacity. Wrap its entry point so that
            // Blockbench's texture, layered, and solid shaders all fade correctly.
            if (material.isShaderMaterial) {
                for (const [key, uniform] of Object.entries(original.uniforms)) {
                    if (uniform.value?.isTexture) material.uniforms[key].value = uniform.value;
                    else if (Array.isArray(uniform.value)) material.uniforms[key].value = uniform.value.map((v, i) => v?.isTexture ? v : material.uniforms[key].value[i]);
                }
                material.fragmentShader = material.fragmentShader.replace(
                    /void\s+main\s*\(\s*(?:void)?\s*\)/,
                    'void interactionGhostMain()'
                ) + '\nvoid main() { interactionGhostMain(); gl_FragColor.a *= interactionGhostOpacity; }';
                material.fragmentShader = 'uniform float interactionGhostOpacity;\n' + material.fragmentShader;
                material.uniforms.interactionGhostOpacity = {value: config.opacity};
            }
        }
        material.opacity = finite(original.opacity, 1) * config.opacity;
        material.transparent = true;
        material.depthWrite = false;
        material.depthTest = !config.xray;
        materials.add(material);
        return material;
    }
    function build(source, config) {
        const materials = new Set(), geometries = new Set(), mapping = new Map();
        const originals = new Set(Object.values(source.nodes_3d));
        function copy(object) {
            const clone = object.clone(false);
            // In Blockbench's Three.js r129, Mesh.copy ignores the recursive
            // argument. Discard those implicit children before our owned copy.
            clone.clear();
            // Some exporters traverse the whole scene and resolve nodes by name.
            // Tabs opened from the same file can contain identical node UUIDs.
            clone.name = ID + ':' + source.uuid + ':' + object.name;
            clone.no_export = true;
            mapping.set(object, clone);
            clone.raycast = () => {};
            clone.onBeforeRender = () => {};
            clone.onAfterRender = () => {};
            if (object.geometry) {
                clone.geometry = object.geometry.clone();
                geometries.add(clone.geometry);
                // Remove active-selection shading from the reference geometry.
                const highlight = clone.geometry.getAttribute('highlight');
                if (highlight) highlight.array.fill(0);
            }
            if (object.material) {
                clone.material = Array.isArray(object.material)
                    ? object.material.map(m => materialFor(m, config, materials))
                    : materialFor(object.material, config, materials);
            }
            for (const key of ['fix_position', 'fix_rotation', 'inverse_bind_matrix']) {
                if (object[key]?.clone) clone[key] = object[key].clone();
            }
            if (object.vertex_order) clone.vertex_order = object.vertex_order.slice();
            // Hide editor outlines, bone handles, origin markers, and vertex dots.
            if (object.isLine || object.isPoints || (object.isMesh && !originals.has(object))) clone.visible = false;
            object.children.forEach(child => clone.add(copy(child)));
            return clone;
        }
        let root;
        try {
            root = new THREE.Group();
            root.name = 'Interaction Ghost: ' + label(source);
            root.no_export = true;
            root.add(copy(source.model_3d));
            const nodes = {};
            for (const [uuid, original] of Object.entries(source.nodes_3d)) {
                const clone = mapping.get(original);
                if (!clone) continue;
                nodes[uuid] = clone;
                for (const key of ['outline', 'vertex_points']) {
                    if (mapping.has(original[key])) clone[key] = mapping.get(original[key]);
                }
            }
            // Node.mesh resolves through Project.nodes_3d. This facade points it
            // at owned preview geometry without touching any real project data.
            const facade = Object.create(source);
            Object.defineProperties(facade, {
                nodes_3d: {value: nodes}, model_3d: {value: root.children[0]}
            });
            const uuids = Object.fromEntries([...source.groups, ...source.elements].map(n => [n.uuid, n]));
            const parser = new Animator.MolangParser.constructor();
            Object.defineProperties(parser.global_variables, Object.getOwnPropertyDescriptors(Animator.MolangParser.global_variables));
            parser.context = {};
            const ghost = {source, config, root, nodes, facade, uuids, parser, materials, geometries, failed: false};
            parser.variableHandler = (key, variables) => {
                const button = (source.variable_placeholder_buttons || []).find(b => b.variable === key);
                if (button) return finite(button.value);
                const expression = ghost.variables[key];
                if (expression !== undefined) return parser.parse(expression, variables);
                if (key === 'query.model_scale') return 1 / 16;
            };
            ghost.variables = {};
            String(source.variable_placeholders || '').split('\n').forEach(line => {
                const match = line.match(/^\s*([^=]+?)\s*=\s*(.+)$/);
                if (!match) return;
                const key = match[1].replace(/[\s;]/g, '').replace(/^(v|q|t|c)\./, (_, p) => ({v: 'variable.', q: 'query.', t: 'temp.', c: 'context.'})[p]);
                ghost.variables[key] = match[2];
            });
            Canvas.scene.add(root);
            return ghost;
        } catch (error) {
            root?.removeFromParent();
            materials.forEach(m => m.dispose());
            geometries.forEach(g => g.dispose());
            throw error;
        }
    }
    function animationFor(ghost) {
        const animations = ghost.source.animations || [];
        if (ghost.config.animation === 'rest') return null;
        if (ghost.config.animation !== 'auto') return animations.find(a => a.uuid === ghost.config.animation) || null;
        return animations.find(a => a.selected) || animations.find(a => a.playing) || animations[0] || null;
    }
    function evaluate(ghost, masterTime) {
        const {source, config, root, nodes, parser} = ghost;
        const animation = animationFor(ghost);
        const previous = {
            project: Blockbench.Project, format: Blockbench.Format, uuids: OutlinerNode.uuids,
            time: Timeline.time, parser: Animator.MolangParser, last: Animator._last_values,
            animation: Animation.selected, controller: AnimationController.selected
        };
        try {
            // Synchronous, non-UI context. ALWAYS restored before returning.
            Blockbench.Project = ghost.facade;
            Blockbench.Format = source.format;
            OutlinerNode.uuids = ghost.uuids;
            Animator.MolangParser = parser;
            Animator._last_values = {};
            Animation.selected = animation;
            AnimationController.selected = null;
            Timeline.time = Math.max(0, masterTime + config.offset);
            if (animation?.length > 0) {
                if (config.end === 'hold') Timeline.time = Math.min(Timeline.time, animation.length);
                if (config.end === 'loop') Timeline.time %= animation.length;
            }
            parser.resetVariables();
            parser.context = {animation};
            // Evaluate in the source model's coordinate space, then place it.
            root.position.set(0, 0, 0);
            root.rotation.set(0, 0, 0);
            root.scale.setScalar(1);
            for (const node of [...source.groups, ...source.elements]) {
                const mesh = nodes[node.uuid];
                if (!mesh || !node.constructor.animator) continue;
                if (mesh.fix_position) mesh.position.copy(mesh.fix_position);
                if (mesh.fix_rotation) mesh.rotation.copy(mesh.fix_rotation);
                if (node.constructor.animator.prototype.channels?.scale) mesh.scale.set(1, 1, 1);
            }
            root.updateMatrixWorld(true);
            const ended = animation && config.end === 'native' && animation.loop === 'once' && animation.length > 0 && Timeline.time > animation.length;
            if (animation && !ended) {
                const weight = animation.blend_weight ? Math.max(0, finite(parser.parse(animation.blend_weight), 1)) : 1;
                const animators = [];
                for (const node of [...source.groups, ...source.elements]) {
                    const original = animation.animators[node.uuid];
                    if (!original || !nodes[node.uuid] || typeof original.displayFrame !== 'function') continue;
                    // BoneAnimator caches its group/element; keep that cache private.
                    const animator = Object.create(original);
                    Animator.resetLastValues();
                    animator.displayFrame(weight);
                    animators.push(animator);
                }
                root.updateMatrixWorld(true);
                animators.forEach(animator => {
                    if (typeof animator.displayIK === 'function') animator.displayIK();
                });
                root.updateMatrixWorld(true);
            }
            // Blockbench 5 armature deformation writes only to the cloned buffers.
            if (typeof Animator.displayMeshDeformation === 'function') Animator.displayMeshDeformation();
        } finally {
            Blockbench.Project = previous.project;
            Blockbench.Format = previous.format;
            OutlinerNode.uuids = previous.uuids;
            Timeline.time = previous.time;
            Animator.MolangParser = previous.parser;
            Animator._last_values = previous.last;
            Animation.selected = previous.animation;
            AnimationController.selected = previous.controller;
            root.position.fromArray(config.position);
            root.rotation.set(...config.rotation.map(n => n * Math.PI / 180), 'XYZ');
            root.scale.setScalar(config.scale);
            root.updateMatrixWorld(true);
        }
    }
    function report(error, source) {
        console.error('[Interaction Ghosts]', source ? label(source) : '', error);
        Blockbench.showQuickMessage('Interaction Ghosts: preview failed. See console; use Refresh Ghosts to retry.', 6000);
    }
    function update() {
        if (busy || disposed) return;
        busy = true;
        try {
            if (owner !== Project) { clear(); owner = Project; }
            if (!enabled || !Project) { clear(); return; }
            const showInEditAndPaint = configFor(Project).showInEditAndPaint
                && (Modes.edit || Modes.paint) && !Project.format?.image_editor;
            if (!Modes.animate && !showInEditAndPaint) { clear(); return; }
            const masterTime = Modes.animate ? Timeline.time : 0;
            const refs = sources();
            for (const [uuid, ghost] of ghosts) {
                if (!refs.includes(ghost.source) || !settingsFor(Project, ghost.source).visible) {
                    destroy(ghost); ghosts.delete(uuid);
                }
            }
            for (const source of refs) {
                const config = settingsFor(Project, source);
                if (!config.visible || config.opacity <= 0) continue;
                let ghost = ghosts.get(source.uuid);
                if (!ghost) {
                    try { ghost = build(source, config); ghosts.set(source.uuid, ghost); }
                    catch (error) { config.visible = false; report(error, source); continue; }
                }
                if (ghost.failed) continue;
                try { evaluate(ghost, masterTime); }
                catch (error) { ghost.failed = true; ghost.root.visible = false; report(error, source); }
            }
        } finally { busy = false; }
    }
    function refresh() { clear(); update(); }
    function configure() {
        if (!Project) return;
        const project = Project, refs = sources();
        const config = configFor(project);
        const form = {
            enabled: {label: 'Show reference models', type: 'checkbox', value: enabled},
            showInEditAndPaint: {label: 'Show ghosts in Edit and Paint modes', type: 'checkbox', value: config.showInEditAndPaint},
            help: {type: 'info', text: 'References follow the timeline in Animate mode and use time zero in Edit and Paint modes, plus any configured time offset. Placement is in Blockbench model units; rotation is in degrees. Reference settings apply to this tab for this session.'}
        };
        if (!refs.length) form.empty = {type: 'info', text: 'Open another model in a second tab to use it as a reference.'};
        refs.forEach((source, i) => {
            const c = settingsFor(project, source), prefix = 'r' + i + '_';
            const options = {auto: 'Selected animation (or first loaded)', rest: 'Rest pose'};
            (source.animations || []).forEach(a => { options[a.uuid] = a.name || 'Unnamed animation'; });
            const fields = {
                heading: {type: 'info', text: 'Reference ' + (i + 1) + ': ' + label(source)},
                visible: {label: 'Visible', type: 'checkbox', value: c.visible},
                animation: {label: 'Animation', type: 'select', options, value: c.animation in options ? c.animation : 'auto'},
                opacity: {label: 'Opacity (%)', type: 'number', min: 0, max: 100, value: c.opacity * 100},
                textured: {label: 'Show textures', type: 'checkbox', value: c.textured},
                xray: {label: 'Show through active model', type: 'checkbox', value: c.xray},
                position: {label: 'Position X / Y / Z', type: 'vector', dimensions: 3, value: c.position.slice()},
                rotation: {label: 'Rotation X / Y / Z', type: 'vector', dimensions: 3, value: c.rotation.slice()},
                scale: {label: 'Scale', type: 'number', min: 0.001, step: 0.1, value: c.scale},
                offset: {label: 'Time offset (seconds)', type: 'number', step: 0.05, value: c.offset},
                end: {label: 'At animation end', type: 'select', value: c.end, options: {native: 'Use animation loop setting', hold: 'Hold last pose', loop: 'Loop'}}
            };
            Object.entries(fields).forEach(([key, field]) => { form[prefix + key] = field; });
        });
        dialog = new Dialog(ID + '_settings', {
            title: 'Interaction Ghosts', width: 640, form,
            onConfirm(result) {
                enabled = !!result.enabled;
                config.showInEditAndPaint = !!result.showInEditAndPaint;
                refs.forEach((source, i) => {
                    const key = 'r' + i + '_', c = settingsFor(project, source);
                    Object.assign(c, {
                        visible: !!result[key + 'visible'], animation: result[key + 'animation'],
                        opacity: Math.max(0, Math.min(1, finite(result[key + 'opacity'], 35) / 100)),
                        textured: !!result[key + 'textured'], xray: !!result[key + 'xray'],
                        position: vector(result[key + 'position'], 0), rotation: vector(result[key + 'rotation'], 0),
                        scale: Math.max(0.001, finite(result[key + 'scale'], 1)),
                        offset: finite(result[key + 'offset']), end: result[key + 'end']
                    });
                });
                refresh();
            }
        });
        dialog.show();
    }
    function listen(event, callback) {
        Blockbench.on(event, callback);
        listeners.push([event, callback]);
    }
    Plugin.register(ID, {
        title: 'Interaction Ghosts', author: 'TheDudeFromCI',
        description: 'Transparent previews of other open model tabs with synchronized animations for multi-entity interactions.',
        icon: 'people', version: '1.1.0', min_version: '5.0.0', variant: 'both',
        tags: ['Animation'],
        onload() {
            disposed = false;
            configureAction = new Action(ID + '_settings', {
                name: 'Interaction Ghosts…', icon: 'people', condition: () => !!Project,
                click: configure
            });
            toggleAction = new Action(ID + '_toggle', {
                name: 'Toggle Interaction Ghosts', icon: 'visibility', condition: () => !!Project,
                click() { enabled = !enabled; refresh(); Blockbench.showQuickMessage('Interaction Ghosts ' + (enabled ? 'enabled' : 'disabled')); }
            });
            refreshAction = new Action(ID + '_refresh', {
                name: 'Refresh Interaction Ghosts', icon: 'refresh', condition: () => !!Project,
                click: refresh
            });
            [configureAction, toggleAction, refreshAction].forEach(action => MenuBar.addAction(action, 'tools'));
            listen('display_animation_frame', update);
            // Handles tab closure, paused timelines, and changes of mode.
            listen('render_frame', () => { if (!Timeline.playing) update(); });
            listen('unselect_project', clear);
            listen('select_project', refresh);
            listen('select_mode', refresh);
            listen('unselect_mode', clear);
            update();
        },
        onunload() {
            disposed = true;
            listeners.forEach(([event, callback]) => Blockbench.removeListener(event, callback));
            listeners.length = 0;
            dialog?.hide();
            clear();
            [configureAction, toggleAction, refreshAction].forEach(action => action?.delete());
            owner = null;
        }
    });
})();
