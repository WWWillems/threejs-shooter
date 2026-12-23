"""Modular district assets; metres, Y-up game coordinates, facade toward -Z."""
import bpy, math, json, os
from mathutils import Vector
ROOT='/Users/wwwillems/Projects/threejs-shooter'
scene=bpy.data.scenes.get('Noir district workshop') or bpy.data.scenes.new('Noir district workshop');bpy.context.window.scene=scene
for o in list(scene.objects):bpy.data.objects.remove(o,do_unlink=True)
def xyz(p):return(p[0],-p[2],p[1])
def mat(name,c,metal=0,emit=0):
 m=bpy.data.materials.get(name) or bpy.data.materials.new(name);m.use_nodes=True;p=m.node_tree.nodes.get('Principled BSDF');v=tuple((x/12.92 if x<.04045 else ((x+.055)/1.055)**2.4) for x in c);p.inputs['Base Color'].default_value=(*v,1);p.inputs['Roughness'].default_value=.8 if metal==0 else .4;p.inputs['Metallic'].default_value=metal
 if emit:p.inputs['Emission Color'].default_value=(*c,1);p.inputs['Emission Strength'].default_value=emit
 return m
brick=mat('brick-soot',(.35,.28,.24));concrete=mat('weathered-concrete',(.5,.49,.46));steel=mat('district-steel',(.16,.2,.22),.7);rust=mat('corrugated-rust',(.31,.27,.22),.5);wood=mat('crate-planks',(.36,.29,.2));tarp=mat('dock-tarpaulin',(.28,.31,.21));rubber=mat('district-rubber',(.055,.06,.07));glass=mat('district-glass',(.12,.2,.24),.45);lit=mat('district-window',(.8,.48,.2),0,1.2);neon=mat('pawn-neon',(.95,.055,.03),0,4);ivory=mat('district-lettering',(.72,.64,.43));paint=mat('district-vehicle',(.17,.23,.25),.35)
parts=[];roots=[];stats={};root=None
def finish(o,n,m):
 o.name=n;o.parent=root;o.data.materials.append(m);parts.append(o);return o
def box(n,p,s,m,b=.025):
 bpy.ops.mesh.primitive_cube_add(size=1,location=xyz(p));o=bpy.context.object;o.dimensions=(s[0],s[2],s[1]);bpy.ops.object.transform_apply(location=False,rotation=False,scale=True)
 if b:
  mod=o.modifiers.new('worn edge','BEVEL');mod.width=b;mod.segments=1;bpy.ops.object.modifier_apply(modifier=mod.name)
 return finish(o,n,m)
def cyl(n,p,r,h,m,axis='y'):
 bpy.ops.mesh.primitive_cylinder_add(vertices=12,radius=r,depth=h,location=xyz(p));o=bpy.context.object
 if axis=='x':o.rotation_euler.y=math.pi/2
 return finish(o,n,m)
def text(n,p,size,m):
 curve=bpy.data.curves.new('sign lettering','FONT');curve.body=n;curve.align_x='CENTER';curve.size=size;curve.extrude=.003;curve.resolution_u=2;o=bpy.data.objects.new(n,curve);scene.collection.objects.link(o);o.location=xyz(p);o.rotation_euler=(math.pi/2,0,math.pi);bpy.context.view_layer.objects.active=o;o.select_set(True);bpy.ops.object.convert(target='MESH');return finish(bpy.context.object,'sign '+n,m)
def start(k):
 global parts,root
 parts=[];root=bpy.data.objects.new(k,None);scene.collection.objects.link(root);roots.append(root)
def end(k):
 bpy.ops.object.select_all(action='DESELECT')
 for o in parts:o.select_set(True)
 bpy.context.view_layer.objects.active=parts[0];bpy.ops.object.join();o=bpy.context.object;o.name=k+' mesh'
 # World metre box projection, shared material textures are applied at runtime.
 uv=o.data.uv_layers.new(name='Surface UV');o.data.uv_layers.active=uv;uv.active_render=True
 for f in o.data.polygons:
  axes=sorted(range(3),key=lambda a:abs(f.normal[a]))[:2]
  for l in f.loop_indices:
   v=o.matrix_world @ o.data.vertices[o.data.loops[l].vertex_index].co;uv.data[l].uv=(v[axes[0]],v[axes[1]])
 o.data.calc_loop_triangles();stats[k]=len(o.data.loop_triangles);root.select_set(True)
 bpy.ops.export_scene.gltf(filepath=ROOT+'/app/public/models/noir-'+k+'.glb',export_format='GLB',use_selection=True,use_active_scene=True,export_image_format='NONE',export_animations=False)
for kind,w,h,d in [('pawn-store',10,8,7),('bank',12,9,8)]:
 start(kind);box('masonry',(0,h/2,0),(w,h,d),brick);box('stone plinth',(0,.25,0),(w+.15,.5,d+.15),concrete)
 for y in [3.3,h-.3,h]:box('cornice',(0,y,0),(w+.3,.22,d+.3),concrete)
 for y in [4.5,6.6]:
  for x in range(-int(w/2)+1,int(w/2),2):
   box('window recess',(x,y,-d/2-.03),(1.1,1.5,.08),steel);box('warm window',(x,y,-d/2-.09),(.85,1.25,.04),lit if (x+int(y))%3 else glass)
   box('sill',(x,y-.8,-d/2-.15),(1.3,.12,.3),concrete);box('mullion',(x,y,-d/2-.13),(.045,1.3,.045),steel)
 for x in [-w/2+.4,w/2-.4]:box('corner pier',(x,1.7,-d/2-.1),(.5,3,.3),concrete)
 box('store fascia',(0,2.9,-d/2-.2),(w-.8,.65,.25),steel)
 text('LUCKY PAWN' if kind=='pawn-store' else 'RIVERTON BANK',(0,2.72,-d/2-.35),.48,ivory)
 box('entry',(0,1.2,-d/2-.07),(1.65,2.4,.12),steel)
 for x in [-.43,.43]:box('door glass',(x,1.35,-d/2-.15),(.68,1.6,.04),glass);box('door handle',(x*.3,1.1,-d/2-.22),(.04,.4,.05),ivory)
 for x in [-3,3]:
  box('display frame',(x,1.4,-d/2-.1),(2.1,2,.12),steel);box('display glow',(x,1.4,-d/2-.18),(1.85,1.75,.04),lit)
  for a in [-.6,0,.6]:box('security grille',(x+a,1.4,-d/2-.24),(.035,1.8,.025),steel)
 if kind=='pawn-store':
  box('neon backing',(-w/2+.2,4.8,-d/2-.4),(.95,3,.22),steel)
  for i,c in enumerate('PAWN'):text(c,(-w/2+.2,5.7-i*.65,-d/2-.55),.6,neon)
 else:
  for x in [-2,2]:cyl('stone column',(x,1.5,-d/2-.35),.22,2.8,concrete)
 box('roof plant',(1,h+.45,1),(2,.8,1.2),steel);end(kind)
start('stairs')
for i in range(6):box('stone step',(0,(i+1)*.1,1.25-i*.5),(2.4,(i+1)*.2,.5),concrete,.012)
end('stairs')
start('shipping-container');box('container shell',(0,1.3,0),(6,2.6,2.5),rust)
for x in [-2.9,2.9]:
 for z in [-1.2,1.2]:box('corner casting',(x,1.3,z),(.16,2.6,.16),steel)
for z in [-1.26,1.26]:
 for i in range(24):box('corrugation',(-2.85+i*.25,1.3,z),(.065,2.35,.09),rust,.008)
for x in [-1.4,1.4]:box('door locking bar',(x,1.3,-1.33),(.065,2.25,.065),steel)
text('RIVERTON CARGO',(0,1.7,-1.36),.32,ivory);end('shipping-container')
for kind,w,h,d in [('sedan',1.9,1.5,4.4),('minivan',2,2.1,4.6),('minibus',2.3,2.6,6)]:
 start(kind);box('chassis',(0,.65,0),(w,.65,d),paint,.12);cab=d*.52 if kind=='sedan' else d*.83
 box('cabin',(0,(h+.8)/2,.2),(w*.9,h-.8,cab),paint,.12)
 box('windshield',(0,h-.35,-cab/2+.17),(w*.78,.55,.05),glass)
 for x in [-w*.456,w*.456]:
  for i in range(2 if kind!='minibus' else 4):box('side glazing',(x,h-.35,-cab/2+.6+i*(cab-.65)/(2 if kind!='minibus' else 4)),(.04,.5,.65),glass)
  for z in [-d*.3,d*.3]:cyl('tire',(x,.4,z),.4,.24,rubber,'x');cyl('wheel hub',(x*1.11,.4,z),.21,.025,steel,'x')
 for z in [-d/2,d/2]:box('bumper',(0,.45,z),(w,.16,.15),steel)
 for x in [-w*.32,w*.32]:box('headlight',(x,.75,-d/2-.03),(.35,.17,.04),lit);box('rear light',(x,.8,d/2+.03),(.25,.16,.04),neon)
 end(kind)
start('signpost');cyl('post',(0,1.5,0),.07,3,steel);box('street sign',(0,2.8,0),(1.7,.36,.07),paint);text('W 47 ST',(0,2.7,-.05),.24,ivory);end('signpost')
start('pallet')
for x in [-.48,0,.48]:box('pallet bearer',(x,.08,0),(.16,.16,1),wood,.005)
for z in [-.42,-.21,0,.21,.42]:box('pallet slat',(0,.18,z),(1.2,.04,.15),wood,.003)
end('pallet')
start('tarp-crates');box('crate stack',(0,.7,0),(2.3,1.4,1.6),wood)
# Drape cross-section with uneven hem and broad folds, triangulated cloth.
verts=[];faces=[];profile=[(-1.25,.7),(-1.18,1.45),(-.8,1.59),(0,1.57),(.8,1.6),(1.2,1.4),(1.25,.5)]
for j in range(13):
 z=-.9+j*.15
 for x,y in profile:verts.append(xyz((x,y+.045*math.sin(j*2+x*4),z)))
for j in range(12):
 for i in range(6):a=j*7+i;faces.append((a,a+1,a+8,a+7))
m=bpy.data.meshes.new('draped tarp');m.from_pydata(verts,[],faces);m.update();o=bpy.data.objects.new('draped tarp',m);scene.collection.objects.link(o);finish(o,'draped tarp',tarp);mod=o.modifiers.new('cloth backing','SOLIDIFY');mod.thickness=.012;bpy.context.view_layer.objects.active=o;bpy.ops.object.modifier_apply(modifier=mod.name);end('tarp-crates')
start('roadblock')
verts=[xyz((x,y,z)) for x in [-1.5,1.5] for y,z in [(0,-.35),(.25,-.35),(.85,-.15),(1.1,-.15),(1.1,.15),(.85,.15),(.25,.35),(0,.35)]];faces=[tuple(range(7,-1,-1)),tuple(range(8,16))]+[(i,(i+1)%8,(i+1)%8+8,i+8) for i in range(8)];m=bpy.data.meshes.new('jersey profile');m.from_pydata(verts,[],faces);m.update();o=bpy.data.objects.new('barrier',m);scene.collection.objects.link(o);finish(o,'jersey barrier',concrete);end('roadblock')
for kind in ['concrete-wall','graffiti-wall']:
 start(kind);box('concrete panel',(0,1.2,0),(4,2.4,.35),concrete);box('wall cap',(0,2.4,0),(4.1,.14,.48),concrete)
 for x in [-1.8,1.8]:box('wall pier',(x,1.2,0),(.25,2.5,.5),concrete)
 if kind=='graffiti-wall':text('NO KINGS',(0,1.3,-.2),.5,ivory);text('OWN THE NIGHT',(0,.65,-.2),.28,ivory)
 end(kind)
# Attach existing approved textures after export so GLBs reference no embedded images.
for m in [brick,concrete,rust,wood,tarp]:
 slug=m.name;folder=ROOT+'/app/public/textures/'+slug
 if not os.path.exists(folder):continue
 nt=m.node_tree;p=nt.nodes.get('Principled BSDF')
 for suffix,socket in [('basecolor','Base Color'),('roughness','Roughness'),('normal','Normal')]:
  path=folder+'/'+slug+'_'+suffix+('.png' if suffix=='normal' else '.jpg');n=nt.nodes.new('ShaderNodeTexImage');n.image=bpy.data.images.load(path,check_existing=True)
  if suffix!='basecolor':n.image.colorspace_settings.name='Non-Color'
  if suffix=='normal':q=nt.nodes.new('ShaderNodeNormalMap');q.inputs['Strength'].default_value=.4;nt.links.new(n.outputs['Color'],q.inputs['Color']);nt.links.new(q.outputs[0],p.inputs[socket])
  else:nt.links.new(n.outputs['Color'],p.inputs[socket])
for i,o in enumerate(roots):o.location=((i%4)*15,(i//4)*12,0)
world=bpy.data.worlds.new('District review');world.use_nodes=True;world.node_tree.nodes['Background'].inputs[1].default_value=.45;scene.world=world
bpy.ops.object.light_add(type='AREA',location=(15,10,35));bpy.context.object.data.energy=12000;bpy.context.object.data.size=25
bpy.ops.object.camera_add(location=(58,65,60));cam=bpy.context.object;cam.rotation_euler=(Vector((20,18,1))-cam.location).to_track_quat('-Z','Y').to_euler();cam.data.type='ORTHO';cam.data.ortho_scale=70;scene.camera=cam
scene.render.engine='CYCLES';scene.cycles.samples=16;scene.render.resolution_x=1400;scene.render.resolution_y=1000;scene.render.resolution_percentage=100;scene.render.filepath=ROOT+'/assets/blender/noir-district-preview.png';bpy.ops.render.render(write_still=True)
bpy.data.libraries.write(ROOT+'/assets/blender/noir-district.blend',{scene},path_remap='RELATIVE',fake_user=True);print(json.dumps(stats))
