import { useEffect, useRef } from 'react'

import { languageForPath, monaco } from '../lib/monaco'

interface DiffEditorProps {
  original: string
  modified: string
  /** Path of the file being diffed, used to pick the syntax highlighting. */
  path: string
  sideBySide: boolean
}

export default function DiffEditor({ original, modified, path, sideBySide }: DiffEditorProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const editorRef = useRef<monaco.editor.IStandaloneDiffEditor | null>(null)

  useEffect(() => {
    const editor = monaco.editor.createDiffEditor(containerRef.current!, {
      readOnly: true,
      automaticLayout: true,
      minimap: { enabled: false },
      renderOverviewRuler: false,
      scrollBeyondLastLine: false,
      hideUnchangedRegions: { enabled: true },
      diffAlgorithm: 'advanced',
    })
    editorRef.current = editor
    return () => {
      const model = editor.getModel()
      editor.dispose()
      model?.original.dispose()
      model?.modified.dispose()
      editorRef.current = null
    }
  }, [])

  useEffect(() => {
    const editor = editorRef.current
    if (!editor) return
    const language = languageForPath(path)
    const previous = editor.getModel()
    editor.setModel({
      original: monaco.editor.createModel(original, language),
      modified: monaco.editor.createModel(modified, language),
    })
    previous?.original.dispose()
    previous?.modified.dispose()
  }, [original, modified, path])

  useEffect(() => {
    editorRef.current?.updateOptions({ renderSideBySide: sideBySide })
  }, [sideBySide])

  return <div className="diff-editor" ref={containerRef} />
}
