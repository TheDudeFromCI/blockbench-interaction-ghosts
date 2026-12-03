/* Run against a built Blockbench checkout; see README.md. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');

(async () => {
    const checkout = path.resolve(process.env.BLOCKBENCH_DIR || '../blockbench');
    assert.ok(fs.existsSync(path.join(checkout, 'dist/bundle.js')), 'Build Blockbench first');
    const server = http.createServer((req, res) => {
        const pathname = decodeURIComponent(req.url.split('?')[0]);
        const file = path.resolve(checkout, '.' + (pathname === '/' ? '/index.html' : pathname));
        if (!file.startsWith(checkout + path.sep)) return res.writeHead(403).end();
        res.setHeader('Content-Type', ({'.js': 'application/javascript', '.css': 'text/css', '.html': 'text/html', '.json': 'application/json', '.svg': 'image/svg+xml'})[path.extname(file)] || 'application/octet-stream');
        fs.readFile(file, (error, bytes) => error ? res.writeHead(404).end() : res.end(bytes));
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    let browser;
    try {
        browser = await chromium.launch({
            executablePath: process.env.CHROMIUM_PATH || undefined,
            headless: true, args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader']
        });
        const page = await browser.newPage({viewport: {width: 1440, height: 1000}});
        const errors = [];
        page.on('console', msg => { if (msg.type() === 'error' && msg.text().includes('Interaction Ghosts')) errors.push(msg.text()); });
        await page.goto('http://127.0.0.1:' + server.address().port);
        await page.waitForFunction(() => typeof Formats !== 'undefined' && typeof Animator !== 'undefined');
        await page.evaluate(() => {
            window.fixture = {};
            function model(name) {
                newProject(Formats.free);
                Project.name = name;
                const body = new Group({name: 'body', origin: [0, 0, 0]}).init();
                new Cube({name: 'torso', from: [-2, 4, -2], to: [2, 12, 2], color: 1}).addTo(body).init();
                new Cube({name: 'head', from: [-2, 12, -2], to: [2, 16, 2], color: 1}).addTo(body).init();
                new Cube({name: 'legs', from: [-2, 0, -1], to: [2, 4, 1], color: 1}).addTo(body).init();
                const arm = new Group({name: 'handshake_arm', origin: [0, 10, 0]}).addTo(body).init();
                new Cube({name: 'arm', from: [0, 9, -1], to: [9, 11, 1], color: 3}).addTo(arm).init();
                const animation = new Animation({name: 'handshake', length: 2, loop: 'hold'}).add();
                const animator = animation.getBoneAnimator(arm);
                for (const [time, z] of [[0, -70], [0.8, 0], [1.1, 5], [1.4, -5], [1.7, 0], [2, -70]]) {
                    animator.addKeyframe({channel: 'rotation', time, interpolation: 'linear', data_points: [{x: 0, y: 0, z}]});
                }
                animation.select();
                Modes.options.animate.select();
                Canvas.updateAll();
                return {project: Project, arm, animation, animator};
            }
            fixture.a = model('Handshake Initiator');
            fixture.b = model('Handshake Receiver');
            fixture.a.project.select();
            Timeline.setTime(0.4);
            Animator.preview();
            Plugins.registered.interaction_ghosts = new Plugin('interaction_ghosts');
        });
        if (process.env.EXAMPLE_DIR) {
            fs.mkdirSync(process.env.EXAMPLE_DIR, {recursive: true});
            const examples = await page.evaluate(() => {
                const a = Codecs.project.compile();
                fixture.b.project.select();
                const b = Codecs.project.compile();
                fixture.a.project.select();
                Timeline.setTime(0.4); Animator.preview();
                return [a, b];
            });
            ['handshake_initiator.bbmodel', 'handshake_receiver.bbmodel'].forEach((name, i) => fs.writeFileSync(path.join(process.env.EXAMPLE_DIR, name), examples[i]));
        }
        await page.addScriptTag({path: path.resolve(__dirname, '../interaction_ghosts.js')});
        const first = await page.evaluate(() => {
            const ghost = Canvas.scene.children.find(n => n.name.startsWith('Interaction Ghost:'));
            const bone = ghost?.getObjectByName('interaction_ghosts:' + fixture.b.project.uuid + ':' + fixture.b.arm.uuid);
            return {ghosts: Canvas.scene.children.filter(n => n.name.startsWith('Interaction Ghost:')).length,
                name: ghost?.name, angle: bone?.rotation.z, active: Project === fixture.a.project,
                time: Timeline.time, boneNames: ghost?.children[0].children.map(n => n.name)};
        });
        assert.equal(first.ghosts, 1, JSON.stringify({first, errors}));
        assert.equal(first.active, true);
        assert.equal(first.time, 0.4);
        assert.ok(Math.abs(first.angle - (-35 * Math.PI / 180)) < 1e-7, JSON.stringify(first));
        console.log('PASS: native interpolation, initial preview, active context preservation');

        await page.evaluate(() => BarItems.interaction_ghosts_settings.click());
        await page.screenshot({path: process.env.CONFIG_SCREENSHOT || '/tmp/interaction-ghosts-settings.png'});
        const dialogCheck = await page.evaluate(() => {
            const d = Dialog.open;
            const result = d.getFormResult();
            result.r0_position = [18, 0, 0]; result.r0_rotation = [0, 180, 0];
            result.r0_opacity = 40;
            d.onConfirm(result); d.hide();
            return {position: result.r0_position, vectorType: Array.isArray(result.r0_position)};
        });
        assert.equal(dialogCheck.vectorType, true);
        const checks = await page.evaluate(() => {
            const check = (condition, name) => { if (!condition) throw new Error(name); return name; };
            const results = [];
            const root = () => Canvas.scene.children.find(n => n.name.startsWith('Interaction Ghost:'));
            const angle = () => root().getObjectByName('interaction_ghosts:' + fixture.b.project.uuid + ':' + fixture.b.arm.uuid).rotation.z;
            const sourceBone = fixture.b.project.nodes_3d[fixture.b.arm.uuid];
            const sourceAngle = sourceBone.rotation.z;
            const currentParser = Animator.MolangParser;
            Timeline.setTime(0.8); Animator.preview();
            results.push(check(Math.abs(angle()) < 1e-7, 'scrub to reach pose'));
            results.push(check(root().position.x === 18 && Math.abs(root().rotation.y - Math.PI) < 1e-7, 'placement'));
            Timeline.setTime(3); Animator.preview();
            results.push(check(Math.abs(angle() + 70 * Math.PI / 180) < 1e-7, 'hold at clip end'));
            fixture.b.animation.loop = 'loop';
            Timeline.setTime(2.4); Animator.preview();
            results.push(check(Math.abs(angle() + 35 * Math.PI / 180) < 1e-7, 'loop synchronization'));
            fixture.b.animation.loop = 'once';
            Timeline.setTime(3); Animator.preview();
            results.push(check(Math.abs(angle()) < 1e-7, 'once returns to rest after end'));
            fixture.b.animation.loop = 'hold';
            results.push(check(sourceBone.rotation.z === sourceAngle, 'source transforms unchanged'));
            results.push(check(Animator.MolangParser === currentParser, 'Molang parser restored'));
            let mesh; root().traverse(n => { if (n.isMesh) mesh = n; });
            results.push(check(mesh.material.transparent && mesh.material.depthWrite === false, 'transparent material'));
            results.push(check(mesh.material.uniforms.interactionGhostOpacity.value === 0.4, 'shader opacity'));
            const realMesh = fixture.b.project.nodes_3d[fixture.b.project.elements.at(-1).uuid];
            results.push(check(mesh.geometry !== realMesh.geometry && mesh.material !== realMesh.material, 'owned rendering resources'));
            const intersections = []; mesh.raycast(null, intersections);
            results.push(check(intersections.length === 0, 'ghost cannot be selected'));
            // Frame evaluation must restore every shared context even on failure.
            const original = fixture.b.animator.displayFrame;
            fixture.b.animator.displayFrame = () => { throw new Error('deliberate test failure'); };
            const uuids = OutlinerNode.uuids, last = Animator._last_values;
            Timeline.setTime(0.4); Animator.preview();
            results.push(check(Project === fixture.a.project && Timeline.time === 0.4 && Animator.MolangParser === currentParser && OutlinerNode.uuids === uuids && Animation.selected === fixture.a.animation, 'exception restores context'));
            results.push(check(root().visible === false, 'failed ghost hidden'));
            fixture.b.animator.displayFrame = original;
            BarItems.interaction_ghosts_refresh.click();
            results.push(check(root().visible, 'refresh recovers failed preview'));
            const setEditAndPaintVisibility = value => {
                BarItems.interaction_ghosts_settings.click();
                const dialog = Dialog.open;
                const options = dialog.getFormResult();
                options.showInEditAndPaint = value;
                dialog.onConfirm(options);
                dialog.hide();
            };
            Modes.options.edit.select();
            results.push(check(!root(), 'hidden in Edit by default'));
            Modes.options.paint.select();
            results.push(check(!root(), 'hidden in Paint by default'));
            Modes.options.edit.select();
            setEditAndPaintVisibility(true);
            results.push(check(root()?.visible && Math.abs(angle()) < 1e-7, 'Edit shows the unanimated reference pose'));
            Modes.options.paint.select();
            results.push(check(root()?.visible && Math.abs(angle()) < 1e-7, 'Paint shows the unanimated reference pose'));
            BarItems.interaction_ghosts_toggle.click();
            results.push(check(!root(), 'global visibility hides ghosts in Paint'));
            BarItems.interaction_ghosts_toggle.click();
            results.push(check(root()?.visible, 'global visibility restores ghosts in Paint'));
            setEditAndPaintVisibility(false);
            results.push(check(!root(), 'disabling the option hides ghosts in Paint'));
            Modes.options.animate.select();
            Timeline.setTime(0.4); Animator.preview();
            results.push(check(root()?.visible && Math.abs(angle() + 35 * Math.PI / 180) < 1e-7, 'timeline synchronization resumes in Animate'));
            fixture.b.project.select();
            results.push(check(root().name.endsWith('Initiator') && Project === fixture.b.project, 'tab switching reverses reference'));
            fixture.a.project.select();
            results.push(check(root().position.x === 18, 'per-tab settings retained'));
            return results;
        });
        checks.forEach(name => console.log('PASS: ' + name));
        const additional = await page.evaluate(async () => {
            const check = (condition, name) => { if (!condition) throw new Error(name); return name; };
            const results = [];
            const roots = () => Canvas.scene.children.filter(n => n.name.startsWith('Interaction Ghost:'));
            const angle = () => roots()[0].getObjectByName('interaction_ghosts:' + fixture.b.project.uuid + ':' + fixture.b.arm.uuid).rotation.z;
            const setOptions = options => {
                BarItems.interaction_ghosts_settings.click();
                const d = Dialog.open, values = d.getFormResult();
                Object.assign(values, options); d.onConfirm(values); d.hide();
            };
            Timeline.setTime(0.2);
            setOptions({r0_offset: 0.6});
            results.push(check(Math.abs(angle()) < 1e-7 && Timeline.time === 0.2, 'positive time offset'));
            setOptions({r0_offset: -1});
            results.push(check(Math.abs(angle() + 70 * Math.PI / 180) < 1e-7, 'negative offset clamps at zero'));
            setOptions({r0_offset: 0, r0_animation: 'rest'});
            results.push(check(Math.abs(angle()) < 1e-7, 'explicit rest pose'));
            setOptions({r0_animation: 'auto', r0_opacity: 0});
            results.push(check(roots().length === 0, 'zero opacity removes preview'));
            setOptions({r0_opacity: 40, r0_textured: false, r0_xray: true});
            let material;
            roots()[0].traverse(n => { if (n.isMesh) material = n.material; });
            results.push(check(material.isMeshBasicMaterial && !material.depthTest, 'untextured x-ray mode'));
            setOptions({r0_textured: true, r0_xray: false});
            // Native expression evaluation must use the reference's variables.
            const original = fixture.b.animator.rotation[0].data_points[0].z;
            fixture.b.animator.rotation[0].data_points[0].z = 'query.anim_time * 100 + 10';
            Timeline.setTime(0); Animator.preview();
            results.push(check(Math.abs(angle() - 10 * Math.PI / 180) < 1e-7, 'native Molang expression'));
            fixture.b.animator.rotation[0].data_points[0].z = original;
            newProject(Formats.free);
            Project.name = 'Static prop';
            new Cube({from: [0, 0, 0], to: [2, 2, 2]}).init();
            const prop = Project;
            fixture.a.project.select();
            results.push(check(roots().length === 2, 'multiple references including an unanimated model'));
            await prop.close(true);
            fixture.a.project.select();
            Blockbench.dispatchEvent('render_frame');
            results.push(check(roots().length === 1, 'closing a reference removes its preview'));
            return results;
        });
        additional.forEach(name => console.log('PASS: ' + name));
        // Playback is tested through Blockbench's real play/pause controls.
        await page.evaluate(() => { Timeline.setTime(0); Timeline.start(); });
        await page.waitForTimeout(300);
        const playback = await page.evaluate(() => {
            Timeline.pause();
            const root = Canvas.scene.children.find(n => n.name.startsWith('Interaction Ghost:'));
            const angle = root.getObjectByName('interaction_ghosts:' + fixture.b.project.uuid + ':' + fixture.b.arm.uuid).rotation.z;
            return {time: Timeline.time, angle};
        });
        assert.ok(playback.time > 0 && playback.time < 0.8, JSON.stringify(playback));
        assert.ok(Math.abs(playback.angle - (-70 + 70 * playback.time / 0.8) * Math.PI / 180) < 1e-6);
        console.log('PASS: real playback stays synchronized');
        await page.evaluate(() => {
            Timeline.setTime(0.8); Animator.preview();
            Preview.selected.loadAnglePreset({position: [27, 18, 40], target: [9, 8, 0], projection: 'perspective'});
            unselectAllElements();
        });
        await page.waitForTimeout(6100); // Let the deliberate error notification expire.
        await page.screenshot({path: process.env.PREVIEW_SCREENSHOT || '/tmp/interaction-ghosts-preview.png'});
        const cleanup = await page.evaluate(() => {
            // Deliberately emulate a node-name UUID collision across tabs.
            const sourceCube = fixture.b.project.nodes_3d[fixture.b.project.elements[0].uuid];
            sourceCube.name = fixture.a.project.elements[0].uuid;
            BarItems.interaction_ghosts_refresh.click();
            const objBefore = Codecs.obj.compile();
            const before = Codecs.project.compile({raw: true});
            const root = Canvas.scene.children.find(n => n.name.startsWith('Interaction Ghost:'));
            let disposedMaterials = 0, disposedGeometry = 0;
            const mats = new Set(), geo = new Set();
            root.traverse(n => { if (n.geometry) geo.add(n.geometry); if (n.material) (Array.isArray(n.material) ? n.material : [n.material]).forEach(m => mats.add(m)); });
            mats.forEach(m => m.addEventListener('dispose', () => disposedMaterials++));
            geo.forEach(g => g.addEventListener('dispose', () => disposedGeometry++));
            Plugins.registered.interaction_ghosts.onunload();
            const after = Codecs.project.compile({raw: true});
            const objAfter = Codecs.obj.compile();
            return {count: Canvas.scene.children.filter(n => n.name.startsWith('Interaction Ghost:')).length,
                dataUnchanged: JSON.stringify(before) === JSON.stringify(after),
                objUnchanged: JSON.stringify(objBefore) === JSON.stringify(objAfter),
                disposedMaterials, disposedGeometry, materials: mats.size, geometry: geo.size,
                actionsRemoved: !BarItems.interaction_ghosts_settings};
        });
        assert.equal(cleanup.count, 0);
        assert.equal(cleanup.dataUnchanged, true);
        assert.equal(cleanup.objUnchanged, true);
        assert.equal(cleanup.disposedMaterials, cleanup.materials);
        assert.equal(cleanup.disposedGeometry, cleanup.geometry);
        assert.equal(cleanup.actionsRemoved, true);
        assert.equal(errors.length, 1, JSON.stringify(errors)); // intentional exception above
        console.log('PASS: export exclusion, resource disposal, action removal');
        console.log('All integration checks passed. Blockbench ' + await page.evaluate(() => Blockbench.version));
    } finally {
        if (browser) await browser.close();
        await new Promise(resolve => server.close(resolve));
    }
})().catch(error => { console.error(error); process.exitCode = 1; });
