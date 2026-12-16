import CodeBlockLowlight from '@tiptap/extension-code-block-lowlight';
import {
    NodeViewContent,
    NodeViewWrapper,
    ReactNodeViewRenderer,
    type NodeViewProps
} from '@tiptap/react';
import { Check, Copy } from 'lucide-react';
import { useState } from 'react';

export const CODE_LANGUAGES = [
    { value: 'plaintext', label: 'Plain text' },
    { value: 'bash', label: 'Bash' },
    { value: 'java', label: 'Java' },
    { value: 'python', label: 'Python' },
    { value: 'javascript', label: 'JavaScript' },
    { value: 'typescript', label: 'TypeScript' },
    { value: 'xml', label: 'HTML / XML' },
    { value: 'css', label: 'CSS' },
    { value: 'json', label: 'JSON' },
    { value: 'sql', label: 'SQL' },
    { value: 'yaml', label: 'YAML' },
    { value: 'c', label: 'C' },
    { value: 'cpp', label: 'C++' },
    { value: 'go', label: 'Go' },
    { value: 'rust', label: 'Rust' },
    { value: 'markdown', label: 'Markdown' }
] as const;

const CodeBlockView = ({ node, updateAttributes }: NodeViewProps) => {
    const [copied, setCopied] = useState(false);
    const language =
        typeof node.attrs.language === 'string' && node.attrs.language
            ? node.attrs.language
            : 'plaintext';

    const handleCopy = async () => {
        await navigator.clipboard?.writeText(node.textContent).catch(() => undefined);
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1500);
    };

    return (
        <NodeViewWrapper className="consider-codeblock my-3 overflow-hidden rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-sidebar)]">
            <div
                contentEditable={false}
                className="flex h-8 items-center justify-between border-b border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 select-none"
            >
                <select
                    aria-label="Code language"
                    value={language}
                    onChange={(e) => updateAttributes({ language: e.target.value })}
                    className="h-6 cursor-pointer rounded-[5px] bg-transparent px-1 text-[11px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-raised)] hover:text-[var(--text-primary)] focus:outline-none"
                >
                    {CODE_LANGUAGES.map((lang) => (
                        <option
                            key={lang.value}
                            value={lang.value}
                            className="bg-[var(--bg-surface)] text-[var(--text-primary)]"
                        >
                            {lang.label}
                        </option>
                    ))}
                </select>

                <button
                    type="button"
                    onClick={() => void handleCopy()}
                    aria-label="Copy code"
                    className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-[5px] text-[var(--text-muted)] hover:bg-[var(--bg-raised)] hover:text-[var(--text-primary)]"
                >
                    {copied ? (
                        <Check size={13} strokeWidth={1.75} className="text-[var(--positive)]" />
                    ) : (
                        <Copy size={13} strokeWidth={1.5} />
                    )}
                </button>
            </div>

            <pre className="!m-0 !rounded-none !border-0 !bg-transparent">
                <NodeViewContent as="code" className={`language-${language}`} />
            </pre>
        </NodeViewWrapper>
    );
};

export const ConsiderCodeBlock = CodeBlockLowlight.extend({
    addNodeView() {
        return ReactNodeViewRenderer(CodeBlockView);
    }
});
