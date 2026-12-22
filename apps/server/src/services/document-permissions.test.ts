import { describe, expect, it } from 'vitest';
import {
    computeDocumentAccess,
    hasAtLeastAccess,
    type DocumentAclNode
} from './document-permissions.js';

describe('document permissions resolution', () => {
    const docs = new Map<string, DocumentAclNode>([
        ['cat-open', { id: 'cat-open', parentId: null, defaultAccess: 'inherit' }],
        ['cat-readonly', { id: 'cat-readonly', parentId: null, defaultAccess: 'view' }],
        ['cat-private', { id: 'cat-private', parentId: null, defaultAccess: 'none' }],
        ['doc-in-open', { id: 'doc-in-open', parentId: 'cat-open', defaultAccess: 'inherit' }],
        ['doc-in-readonly', { id: 'doc-in-readonly', parentId: 'cat-readonly', defaultAccess: 'inherit' }],
        ['doc-child-override', { id: 'doc-child-override', parentId: 'cat-readonly', defaultAccess: 'edit' }],
        ['doc-in-private', { id: 'doc-in-private', parentId: 'cat-private', defaultAccess: 'inherit' }]
    ]);

    it('always grants manage to workspace owner and admin', () => {
        const overrides = new Map([['cat-private', 'none' as const]]);
        expect(computeDocumentAccess('doc-in-private', docs, overrides, 'owner')).toBe('manage');
        expect(computeDocumentAccess('doc-in-private', docs, overrides, 'admin')).toBe('manage');
    });

    it('inherits category defaultAccess down to child documents', () => {
        const empty = new Map();
        expect(computeDocumentAccess('doc-in-open', docs, empty, 'member')).toBe('edit');
        expect(computeDocumentAccess('doc-in-readonly', docs, empty, 'member')).toBe('view');
        expect(computeDocumentAccess('doc-in-private', docs, empty, 'member')).toBe('none');
        expect(computeDocumentAccess('doc-child-override', docs, empty, 'member')).toBe('edit');
    });

    it('prefers more specific user overrides over parent defaults', () => {
        const overrides = new Map([
            ['cat-private', 'view' as const],
            ['doc-in-open', 'none' as const],
            ['doc-in-readonly', 'manage' as const]
        ]);
        expect(computeDocumentAccess('doc-in-private', docs, overrides, 'member')).toBe('view');
        expect(computeDocumentAccess('doc-in-open', docs, overrides, 'member')).toBe('none');
        expect(computeDocumentAccess('doc-in-readonly', docs, overrides, 'member')).toBe('manage');
    });

    it('compares access ranks accurately', () => {
        expect(hasAtLeastAccess('manage', 'edit')).toBe(true);
        expect(hasAtLeastAccess('edit', 'view')).toBe(true);
        expect(hasAtLeastAccess('view', 'edit')).toBe(false);
        expect(hasAtLeastAccess('none', 'view')).toBe(false);
    });
});
