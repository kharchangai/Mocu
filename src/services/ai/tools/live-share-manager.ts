import { join } from '@tauri-apps/api/path';
import { confirm } from '@tauri-apps/plugin-dialog';
import { tool } from '@langchain/core/tools';
import { z } from 'zod';
import { pairedConnection } from '../../../runtime/desktop/remote-sync';
import { createLiveShare, sharesFor, syncLiveShares } from '../../../runtime/desktop/live-shares';
import { shareDirection } from '../../../runtime/sync/live-share';
export function liveShareManager(projectPath: string) {
    return tool(async (args) => {
        const profile = pairedConnection();
        if (!profile)
            return 'Connect your personal server in the Server tab first.';
        if (args.action === 'list')
            return JSON.stringify(sharesFor(profile).map(({ id, localPath, serverRoot, fileName, kind, direction, paused, lastSync, conflicts, error }) => ({ id, localPath, serverPath: serverRoot + (fileName ? '/' + fileName : ''), kind, direction, paused, lastSync, conflicts: conflicts.map(item => item.path), error })));
        if (!args.path || !args.kind || !args.direction)
            return 'Provide a path, file or folder type, and direction.';
        const path = /^(?:[A-Za-z]:[\\/]|\/|\\\\)/.test(args.path) ? args.path : await join(projectPath, args.path);
        if (!await confirm(`Create a continuous ${args.direction === 'both' ? 'two-way' : args.direction === 'push' ? 'PC to server' : 'server to PC'} share for this ${args.kind}?\n\n${path}\nServer: ${args.serverPath ?? 'new dedicated share'}\n\nFuture changes and deletions within this selection will synchronize automatically.`))
            return 'Share creation was declined.';
        const share = await createLiveShare(profile, path, args.kind, args.direction, args.serverPath);
        void syncLiveShares(profile);
        return JSON.stringify({ status: 'created', localPath: path, serverPath: share.serverRoot + (share.fileName ? '/' + share.fileName : ''), direction: share.direction, initialSync: 'pending' });
    }, { name: 'live_share_manager', description: 'List persistent PC/server file and folder shares, or create one with explicit user approval. Use when agents or systems on different hosts need continuously updated shared data. Return and use the actual path on the appropriate host.', schema: z.object({ action: z.enum(['list', 'create']), path: z.string().optional(), kind: z.enum(['file', 'folder']).optional(), direction: shareDirection.optional(), serverPath: z.string().optional().describe('Optional path relative to the server shared storage root') }) });
}
