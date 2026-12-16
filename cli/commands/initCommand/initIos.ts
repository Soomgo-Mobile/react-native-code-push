import path from "path";
import fs from "fs";
// @ts-expect-error -- types for "xcode" are not available
import xcode from "xcode";

export async function initIos(diffUpdates = false) {
    console.log('log: Running iOS setup...');
    const projectDir = path.join(process.cwd(), 'ios');
    const files = fs.readdirSync(projectDir);
    const xcodeprojFile = files.find(file => file.endsWith('.xcodeproj'));
    if (!xcodeprojFile) {
        console.log('log: Could not find .xcodeproj file in ios directory');
        return;
    }
    const projectName = xcodeprojFile.replace('.xcodeproj', '');
    const appDelegatePath = findAppDelegate(path.join(projectDir, projectName));

    // The export hook below lives in the Xcode project alone, so an app that keeps its
    // bundle URL somewhere other than the template's AppDelegate or SceneDelegate still gets it.
    if (!appDelegatePath) {
        console.warn('warn: Could not find AppDelegate or SceneDelegate file. Return `CodePush.bundleURL()` as the JS bundle URL yourself.');
    } else if (appDelegatePath.endsWith('.swift')) {
        await setupSwift(appDelegatePath, projectDir, projectName);
    } else {
        await setupObjectiveC(appDelegatePath);
    }

    if (diffUpdates) {
        const projectPath = path.join(projectDir, xcodeprojFile, 'project.pbxproj');
        const project = xcode.project(projectPath);
        project.parseSync();
        const appTarget = project.getTarget('com.apple.product-type.application');
        const phaseId = appTarget?.target.buildPhases.find(
            (phase: { comment: string; value: string }) => phase.comment === 'Bundle React Native code and images',
        )?.value;
        const phase = phaseId && project.hash.project.objects.PBXShellScriptBuildPhase[phaseId];

        if (!phase) {
            throw new Error('Could not find Bundle React Native code and images in the app target.');
        }

        const script = JSON.parse(phase.shellScript);
        if (!script.includes('export-embedded-bundle.sh')) {
            // Export must not hide a failure of the preceding bundle command.
            const failFastPrefix = /^\s*set -e(?:\r?\n|$)/.test(script) ? '' : 'set -e\n';
            phase.shellScript = JSON.stringify(`${failFastPrefix}${script}\n"$SRCROOT/../node_modules/@bravemobile/react-native-code-push/scripts/export-embedded-bundle.sh"\n`);
            fs.writeFileSync(projectPath, project.writeSync());
            console.log('log: Configured iOS embedded bundle export.');
        }
    }

    console.log('log: Please run `cd ios && pod install` to complete the setup.');
}

export function findAppDelegate(searchPath: string) {
    if (!fs.existsSync(searchPath)) return null;
    const candidates = fs.readdirSync(searchPath)
        .filter(file => (file.startsWith('AppDelegate') && (file.endsWith('.m') || file.endsWith('.mm') || file.endsWith('.swift'))) || file === 'SceneDelegate.swift')
        .map(file => path.join(searchPath, file));
    // RN 0.88+ templates override bundleURL() in SceneDelegate, earlier ones in AppDelegate.
    return candidates.find(file => fs.readFileSync(file, 'utf-8').includes('bundleURL')) ?? candidates[0] ?? null;
}

export function modifyObjectiveCAppDelegate(appDelegateContent: string) {
    const IMPORT_STATEMENT = '#import <CodePush/CodePush.h>';
    if (appDelegateContent.includes(IMPORT_STATEMENT)) {
        console.log('log: AppDelegate already has CodePush imported.');
        return appDelegateContent;
    }

    return appDelegateContent
        .replace('#import "AppDelegate.h"\n', `#import "AppDelegate.h"\n${IMPORT_STATEMENT}\n`)
        .replace('[[NSBundle mainBundle] URLForResource:@"main" withExtension:@"jsbundle"];', '[CodePush bundleURL];');
}

export function modifySwiftAppDelegate(appDelegateContent: string) {
    const CODEPUSH_CALL_STATEMENT = 'CodePush.bundleURL()';
    if (appDelegateContent.includes(CODEPUSH_CALL_STATEMENT)) {
        return appDelegateContent;
    }

    return appDelegateContent
        .replace('Bundle.main.url(forResource: "main", withExtension: "jsbundle")', CODEPUSH_CALL_STATEMENT);
}

async function setupObjectiveC(appDelegatePath: string) {
    const appDelegateContent = fs.readFileSync(appDelegatePath, 'utf-8');
    const newContent = modifyObjectiveCAppDelegate(appDelegateContent);
    fs.writeFileSync(appDelegatePath, newContent);
    logResult(appDelegatePath, newContent !== appDelegateContent, newContent.includes('[CodePush bundleURL]'));
}

async function setupSwift(appDelegatePath: string, projectDir: string, projectName: string) {
    const bridgingHeaderPath = await ensureBridgingHeader(projectDir, projectName);
    if (!bridgingHeaderPath) {
        console.log('log: Failed to create or find bridging header.');
        return;
    }

    const appDelegateContent = fs.readFileSync(appDelegatePath, 'utf-8');
    const newContent = modifySwiftAppDelegate(appDelegateContent);
    fs.writeFileSync(appDelegatePath, newContent);
    logResult(appDelegatePath, newContent !== appDelegateContent, newContent.includes('CodePush.bundleURL()'));
}

function logResult(filePath: string, changed: boolean, configured: boolean) {
    const fileName = path.basename(filePath);
    if (configured) {
        console.log(changed ? `log: Successfully updated ${fileName}.` : `log: ${fileName} already configured for CodePush.`);
    } else {
        console.warn(`warn: Could not find the release bundle URL in ${fileName}. Return \`CodePush.bundleURL()\` as the JS bundle URL yourself.`);
    }
}

async function ensureBridgingHeader(projectDir: string, projectName: string) {
    const projectPath = path.join(projectDir, `${projectName}.xcodeproj`, 'project.pbxproj');
    const myProj = xcode.project(projectPath);

    return new Promise((resolve, reject) => {
        myProj.parse(function (err: unknown) {
            if (err) {
                console.error(`Error parsing Xcode project: ${err}`);
                return reject(err);
            }

            const bridgingHeaderRelativePath = `${projectName}/${projectName}-Bridging-Header.h`;
            const bridgingHeaderAbsolutePath = path.join(projectDir, bridgingHeaderRelativePath);

            const configurations = myProj.pbxXCBuildConfigurationSection();
            for (const name in configurations) {
                const config = configurations[name];
                if (config.buildSettings) {
                    config.buildSettings.SWIFT_OBJC_BRIDGING_HEADER = `"${bridgingHeaderRelativePath}"`;
                }
            }

            if (!fs.existsSync(bridgingHeaderAbsolutePath)) {
                fs.mkdirSync(path.dirname(bridgingHeaderAbsolutePath), { recursive: true });
                fs.writeFileSync(bridgingHeaderAbsolutePath, '#import <CodePush/CodePush.h>\n');
                console.log(`log: Created bridging header at ${bridgingHeaderAbsolutePath}`);
                const groupKey = myProj.findPBXGroupKey({ name: projectName });
                myProj.addHeaderFile(bridgingHeaderRelativePath, { public: true }, groupKey);
            } else {
                const headerContent = fs.readFileSync(bridgingHeaderAbsolutePath, 'utf-8');
                if (!headerContent.includes('#import <CodePush/CodePush.h>')) {
                    fs.appendFileSync(bridgingHeaderAbsolutePath, '\n#import <CodePush/CodePush.h>\n');
                    console.log(`log: Updated bridging header at ${bridgingHeaderAbsolutePath}`);
                }
            }

            fs.writeFileSync(projectPath, myProj.writeSync());
            console.log('log: Updated Xcode project with bridging header path.');
            resolve(bridgingHeaderAbsolutePath);
        });
    });
}
