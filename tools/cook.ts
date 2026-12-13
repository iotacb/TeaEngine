import { pack } from './pack'
import { createMeridian, resources } from '../examples/meridian/world'

await pack(createMeridian(), 'meridian', resources)
