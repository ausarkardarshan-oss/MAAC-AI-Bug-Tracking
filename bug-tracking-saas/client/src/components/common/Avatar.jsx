const SIZE_MAP = {
  xs:  { wrapper: 'w-6 h-6',  text: 'text-[9px]',  indicator: 'w-1.5 h-1.5 border' },
  sm:  { wrapper: 'w-8 h-8',  text: 'text-[11px]', indicator: 'w-2 h-2 border' },
  md:  { wrapper: 'w-9 h-9',  text: 'text-sm',     indicator: 'w-2.5 h-2.5 border-2' },
  lg:  { wrapper: 'w-11 h-11',text: 'text-base',   indicator: 'w-3 h-3 border-2' },
  xl:  { wrapper: 'w-14 h-14',text: 'text-lg',     indicator: 'w-3.5 h-3.5 border-2' },
  '2xl':{ wrapper: 'w-20 h-20',text: 'text-2xl',  indicator: 'w-4 h-4 border-2' },
}

function getInitials(name) {
  if (!name) return '?'
  const parts = name.trim().split(/\s+/)
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase()
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase()
}

function getColorFromName(name) {
  if (!name) return 'from-slate-400 to-slate-500'
  const colors = [
    'from-indigo-500 to-violet-600',
    'from-blue-500 to-cyan-600',
    'from-green-500 to-emerald-600',
    'from-amber-500 to-orange-600',
    'from-pink-500 to-rose-600',
    'from-purple-500 to-indigo-600',
    'from-teal-500 to-green-600',
    'from-red-500 to-pink-600',
  ]
  let hash = 0
  for (let i = 0; i < name.length; i++) hash = name.charCodeAt(i) + ((hash << 5) - hash)
  return colors[Math.abs(hash) % colors.length]
}

/**
 * @param {{
 *   src?: string,
 *   name?: string,
 *   size?: 'xs'|'sm'|'md'|'lg'|'xl'|'2xl',
 *   online?: boolean,
 *   className?: string,
 *   title?: string,
 * }} props
 */
export default function Avatar({ src, name, size = 'md', online, className = '', title }) {
  const s = SIZE_MAP[size] || SIZE_MAP.md
  const initials = getInitials(name)
  const gradient = getColorFromName(name)

  return (
    <div
      className={`relative inline-flex shrink-0 ${className}`}
      title={title || name}
    >
      {src ? (
        <img
          src={src}
          alt={name || 'Avatar'}
          className={`${s.wrapper} rounded-full object-cover ring-2 ring-white dark:ring-slate-900`}
          onError={(e) => { e.target.style.display = 'none'; e.target.nextSibling.style.display = 'flex' }}
        />
      ) : null}
      <div
        className={`${s.wrapper} rounded-full bg-gradient-to-br ${gradient} flex items-center justify-center font-semibold text-white ${src ? 'hidden' : 'flex'}`}
      >
        <span className={s.text}>{initials}</span>
      </div>
      {online !== undefined && (
        <span
          className={`absolute bottom-0 right-0 ${s.indicator} rounded-full border-white dark:border-slate-900 ${
            online ? 'bg-green-500' : 'bg-slate-400'
          }`}
        />
      )}
    </div>
  )
}
