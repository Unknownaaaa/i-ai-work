(function () {
  var __mods = {};
  var __cache = {};
  function __req(id) {
    if (__cache[id]) return __cache[id].exports;
    var m = { exports: {} }; __cache[id] = m;
    __mods[id](m, m.exports, __req);
    return m.exports;
  }
  __mods["core/convex_hull.js"] = function (module, exports, require) {
/* Minimal math shims + adapted from three.js r160 examples/jsm/math/ConvexHull.js (MIT). */
class Vector3 {
  constructor(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; }
  set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; }
  copy(v) { this.x = v.x; this.y = v.y; this.z = v.z; return this; }
  clone() { return new Vector3(this.x, this.y, this.z); }
  add(v) { this.x += v.x; this.y += v.y; this.z += v.z; return this; }
  addVectors(a, b) { this.x = a.x + b.x; this.y = a.y + b.y; this.z = a.z + b.z; return this; }
  addScaledVector(v, s) { this.x += v.x * s; this.y += v.y * s; this.z += v.z * s; return this; }
  sub(v) { this.x -= v.x; this.y -= v.y; this.z -= v.z; return this; }
  subVectors(a, b) { this.x = a.x - b.x; this.y = a.y - b.y; this.z = a.z - b.z; return this; }
  multiplyScalar(s) { this.x *= s; this.y *= s; this.z *= s; return this; }
  cross(v) { return this.crossVectors(this, v); }
  crossVectors(a, b) {
    const ax = a.x, ay = a.y, az = a.z, bx = b.x, by = b.y, bz = b.z;
    this.x = ay * bz - az * by; this.y = az * bx - ax * bz; this.z = ax * by - ay * bx; return this;
  }
  dot(v) { return this.x * v.x + this.y * v.y + this.z * v.z; }
  lengthSq() { return this.x * this.x + this.y * this.y + this.z * this.z; }
  length() { return Math.sqrt(this.lengthSq()); }
  normalize() { const l = this.length() || 1; return this.multiplyScalar(1 / l); }
  negate() { this.x = -this.x; this.y = -this.y; this.z = -this.z; return this; }
  distanceToSquared(v) { const dx = this.x - v.x, dy = this.y - v.y, dz = this.z - v.z; return dx * dx + dy * dy + dz * dz; }
  distanceTo(v) { return Math.sqrt(this.distanceToSquared(v)); }
  equals(v) { return v.x === this.x && v.y === this.y && v.z === this.z; }
  getComponent(i) { return i === 0 ? this.x : (i === 1 ? this.y : this.z); }
  setComponent(i, v) { if (i === 0) this.x = v; else if (i === 1) this.y = v; else this.z = v; return this; }
}
class Plane {
  constructor() { this.normal = new Vector3(); this.constant = 0; }
  setFromCoplanarPoints(a, b, c) {
    const n = new Vector3().subVectors(c, b).cross(new Vector3().subVectors(a, b)).normalize();
    this.normal.copy(n); this.constant = -a.dot(n); return this;
  }
  distanceToPoint(p) { return this.normal.dot(p) + this.constant; }
}
class Line3 {
  constructor(a = new Vector3(), b = new Vector3()) { this.start = a.clone(); this.end = b.clone(); }
  set(a, b) { this.start.copy(a); this.end.copy(b); return this; }
  closestPointToPoint(point, clampToLine, target) {
    const t = this.closestPointToPointParameter(point, clampToLine);
    return target.copy(this.start).addScaledVector(new Vector3().subVectors(this.end, this.start), t);
  }
  closestPointToPointParameter(point, clampToLine) {
    const startP = new Vector3().subVectors(point, this.start);
    const startEnd = new Vector3().subVectors(this.end, this.start);
    const denom = startEnd.dot(startEnd);
    let t = denom ? startP.dot(startEnd) / denom : 0;
    if (clampToLine) t = Math.max(0, Math.min(1, t));
    return t;
  }
}
class Triangle {
  constructor(a = new Vector3(), b = new Vector3(), c = new Vector3()) { this.a = a.clone(); this.b = b.clone(); this.c = c.clone(); }
  set(a, b, c) { this.a.copy(a); this.b.copy(b); this.c.copy(c); return this; }
  getNormal(target) { return target.subVectors(this.c, this.b).cross(new Vector3().subVectors(this.a, this.b)).normalize(); }
  getMidpoint(target) { return target.set((this.a.x + this.b.x + this.c.x) / 3, (this.a.y + this.b.y + this.c.y) / 3, (this.a.z + this.b.z + this.c.z) / 3); }
  getArea() { return 0.5 * new Vector3().subVectors(this.b, this.a).cross(new Vector3().subVectors(this.c, this.a)).length(); }
}
/**
 * Ported from: https://github.com/maurizzzio/quickhull3d/ by Mauricio Poppe (https://github.com/maurizzzio)
 */

const Visible = 0;
const Deleted = 1;

const _v1 = new Vector3();
const _line3 = new Line3();
const _plane = new Plane();
const _closestPoint = new Vector3();
const _triangle = new Triangle();

class ConvexHull {

	constructor() {

		this.tolerance = - 1;

		this.faces = []; // the generated faces of the convex hull
		this.newFaces = []; // this array holds the faces that are generated within a single iteration

		// the vertex lists work as follows:
		//
		// let 'a' and 'b' be 'Face' instances
		// let 'v' be points wrapped as instance of 'Vertex'
		//
		//     [v, v, ..., v, v, v, ...]
		//      ^             ^
		//      |             |
		//  a.outside     b.outside
		//
		this.assigned = new VertexList();
		this.unassigned = new VertexList();

		this.vertices = []; 	// vertices of the hull (internal representation of given geometry data)

	}

	setFromPoints( points ) {

		// The algorithm needs at least four points.

		if ( points.length >= 4 ) {

			this.makeEmpty();

			for ( let i = 0, l = points.length; i < l; i ++ ) {

				this.vertices.push( new VertexNode( points[ i ] ) );

			}

			this.compute();

		}

		return this;

	}

	setFromObject( object ) {

		const points = [];

		object.updateMatrixWorld( true );

		object.traverse( function ( node ) {

			const geometry = node.geometry;

			if ( geometry !== undefined ) {

				const attribute = geometry.attributes.position;

				if ( attribute !== undefined ) {

					for ( let i = 0, l = attribute.count; i < l; i ++ ) {

						const point = new Vector3();

						point.fromBufferAttribute( attribute, i ).applyMatrix4( node.matrixWorld );

						points.push( point );

					}

				}

			}

		} );

		return this.setFromPoints( points );

	}

	containsPoint( point ) {

		const faces = this.faces;

		for ( let i = 0, l = faces.length; i < l; i ++ ) {

			const face = faces[ i ];

			// compute signed distance and check on what half space the point lies

			if ( face.distanceToPoint( point ) > this.tolerance ) return false;

		}

		return true;

	}

	intersectRay( ray, target ) {

		// based on "Fast Ray-Convex Polyhedron Intersection" by Eric Haines, GRAPHICS GEMS II

		const faces = this.faces;

		let tNear = - Infinity;
		let tFar = Infinity;

		for ( let i = 0, l = faces.length; i < l; i ++ ) {

			const face = faces[ i ];

			// interpret faces as planes for the further computation

			const vN = face.distanceToPoint( ray.origin );
			const vD = face.normal.dot( ray.direction );

			// if the origin is on the positive side of a plane (so the plane can "see" the origin) and
			// the ray is turned away or parallel to the plane, there is no intersection

			if ( vN > 0 && vD >= 0 ) return null;

			// compute the distance from the ray’s origin to the intersection with the plane

			const t = ( vD !== 0 ) ? ( - vN / vD ) : 0;

			// only proceed if the distance is positive. a negative distance means the intersection point
			// lies "behind" the origin

			if ( t <= 0 ) continue;

			// now categorized plane as front-facing or back-facing

			if ( vD > 0 ) {

				// plane faces away from the ray, so this plane is a back-face

				tFar = Math.min( t, tFar );

			} else {

				// front-face

				tNear = Math.max( t, tNear );

			}

			if ( tNear > tFar ) {

				// if tNear ever is greater than tFar, the ray must miss the convex hull

				return null;

			}

		}

		// evaluate intersection point

		// always try tNear first since its the closer intersection point

		if ( tNear !== - Infinity ) {

			ray.at( tNear, target );

		} else {

			ray.at( tFar, target );

		}

		return target;

	}

	intersectsRay( ray ) {

		return this.intersectRay( ray, _v1 ) !== null;

	}

	makeEmpty() {

		this.faces = [];
		this.vertices = [];

		return this;

	}

	// Adds a vertex to the 'assigned' list of vertices and assigns it to the given face

	addVertexToFace( vertex, face ) {

		vertex.face = face;

		if ( face.outside === null ) {

			this.assigned.append( vertex );

		} else {

			this.assigned.insertBefore( face.outside, vertex );

		}

		face.outside = vertex;

		return this;

	}

	// Removes a vertex from the 'assigned' list of vertices and from the given face

	removeVertexFromFace( vertex, face ) {

		if ( vertex === face.outside ) {

			// fix face.outside link

			if ( vertex.next !== null && vertex.next.face === face ) {

				// face has at least 2 outside vertices, move the 'outside' reference

				face.outside = vertex.next;

			} else {

				// vertex was the only outside vertex that face had

				face.outside = null;

			}

		}

		this.assigned.remove( vertex );

		return this;

	}

	// Removes all the visible vertices that a given face is able to see which are stored in the 'assigned' vertex list

	removeAllVerticesFromFace( face ) {

		if ( face.outside !== null ) {

			// reference to the first and last vertex of this face

			const start = face.outside;
			let end = face.outside;

			while ( end.next !== null && end.next.face === face ) {

				end = end.next;

			}

			this.assigned.removeSubList( start, end );

			// fix references

			start.prev = end.next = null;
			face.outside = null;

			return start;

		}

	}

	// Removes all the visible vertices that 'face' is able to see

	deleteFaceVertices( face, absorbingFace ) {

		const faceVertices = this.removeAllVerticesFromFace( face );

		if ( faceVertices !== undefined ) {

			if ( absorbingFace === undefined ) {

				// mark the vertices to be reassigned to some other face

				this.unassigned.appendChain( faceVertices );


			} else {

				// if there's an absorbing face try to assign as many vertices as possible to it

				let vertex = faceVertices;

				do {

					// we need to buffer the subsequent vertex at this point because the 'vertex.next' reference
					// will be changed by upcoming method calls

					const nextVertex = vertex.next;

					const distance = absorbingFace.distanceToPoint( vertex.point );

					// check if 'vertex' is able to see 'absorbingFace'

					if ( distance > this.tolerance ) {

						this.addVertexToFace( vertex, absorbingFace );

					} else {

						this.unassigned.append( vertex );

					}

					// now assign next vertex

					vertex = nextVertex;

				} while ( vertex !== null );

			}

		}

		return this;

	}

	// Reassigns as many vertices as possible from the unassigned list to the new faces

	resolveUnassignedPoints( newFaces ) {

		if ( this.unassigned.isEmpty() === false ) {

			let vertex = this.unassigned.first();

			do {

				// buffer 'next' reference, see .deleteFaceVertices()

				const nextVertex = vertex.next;

				let maxDistance = this.tolerance;

				let maxFace = null;

				for ( let i = 0; i < newFaces.length; i ++ ) {

					const face = newFaces[ i ];

					if ( face.mark === Visible ) {

						const distance = face.distanceToPoint( vertex.point );

						if ( distance > maxDistance ) {

							maxDistance = distance;
							maxFace = face;

						}

						if ( maxDistance > 1000 * this.tolerance ) break;

					}

				}

				// 'maxFace' can be null e.g. if there are identical vertices

				if ( maxFace !== null ) {

					this.addVertexToFace( vertex, maxFace );

				}

				vertex = nextVertex;

			} while ( vertex !== null );

		}

		return this;

	}

	// Computes the extremes of a simplex which will be the initial hull

	computeExtremes() {

		const min = new Vector3();
		const max = new Vector3();

		const minVertices = [];
		const maxVertices = [];

		// initially assume that the first vertex is the min/max

		for ( let i = 0; i < 3; i ++ ) {

			minVertices[ i ] = maxVertices[ i ] = this.vertices[ 0 ];

		}

		min.copy( this.vertices[ 0 ].point );
		max.copy( this.vertices[ 0 ].point );

		// compute the min/max vertex on all six directions

		for ( let i = 0, l = this.vertices.length; i < l; i ++ ) {

			const vertex = this.vertices[ i ];
			const point = vertex.point;

			// update the min coordinates

			for ( let j = 0; j < 3; j ++ ) {

				if ( point.getComponent( j ) < min.getComponent( j ) ) {

					min.setComponent( j, point.getComponent( j ) );
					minVertices[ j ] = vertex;

				}

			}

			// update the max coordinates

			for ( let j = 0; j < 3; j ++ ) {

				if ( point.getComponent( j ) > max.getComponent( j ) ) {

					max.setComponent( j, point.getComponent( j ) );
					maxVertices[ j ] = vertex;

				}

			}

		}

		// use min/max vectors to compute an optimal epsilon

		this.tolerance = 3 * Number.EPSILON * (
			Math.max( Math.abs( min.x ), Math.abs( max.x ) ) +
			Math.max( Math.abs( min.y ), Math.abs( max.y ) ) +
			Math.max( Math.abs( min.z ), Math.abs( max.z ) )
		);

		return { min: minVertices, max: maxVertices };

	}

	// Computes the initial simplex assigning to its faces all the points
	// that are candidates to form part of the hull

	computeInitialHull() {

		const vertices = this.vertices;
		const extremes = this.computeExtremes();
		const min = extremes.min;
		const max = extremes.max;

		// 1. Find the two vertices 'v0' and 'v1' with the greatest 1d separation
		// (max.x - min.x)
		// (max.y - min.y)
		// (max.z - min.z)

		let maxDistance = 0;
		let index = 0;

		for ( let i = 0; i < 3; i ++ ) {

			const distance = max[ i ].point.getComponent( i ) - min[ i ].point.getComponent( i );

			if ( distance > maxDistance ) {

				maxDistance = distance;
				index = i;

			}

		}

		const v0 = min[ index ];
		const v1 = max[ index ];
		let v2;
		let v3;

		// 2. The next vertex 'v2' is the one farthest to the line formed by 'v0' and 'v1'

		maxDistance = 0;
		_line3.set( v0.point, v1.point );

		for ( let i = 0, l = this.vertices.length; i < l; i ++ ) {

			const vertex = vertices[ i ];

			if ( vertex !== v0 && vertex !== v1 ) {

				_line3.closestPointToPoint( vertex.point, true, _closestPoint );

				const distance = _closestPoint.distanceToSquared( vertex.point );

				if ( distance > maxDistance ) {

					maxDistance = distance;
					v2 = vertex;

				}

			}

		}

		// 3. The next vertex 'v3' is the one farthest to the plane 'v0', 'v1', 'v2'

		maxDistance = - 1;
		_plane.setFromCoplanarPoints( v0.point, v1.point, v2.point );

		for ( let i = 0, l = this.vertices.length; i < l; i ++ ) {

			const vertex = vertices[ i ];

			if ( vertex !== v0 && vertex !== v1 && vertex !== v2 ) {

				const distance = Math.abs( _plane.distanceToPoint( vertex.point ) );

				if ( distance > maxDistance ) {

					maxDistance = distance;
					v3 = vertex;

				}

			}

		}

		const faces = [];

		if ( _plane.distanceToPoint( v3.point ) < 0 ) {

			// the face is not able to see the point so 'plane.normal' is pointing outside the tetrahedron

			faces.push(
				Face.create( v0, v1, v2 ),
				Face.create( v3, v1, v0 ),
				Face.create( v3, v2, v1 ),
				Face.create( v3, v0, v2 )
			);

			// set the twin edge

			for ( let i = 0; i < 3; i ++ ) {

				const j = ( i + 1 ) % 3;

				// join face[ i ] i > 0, with the first face

				faces[ i + 1 ].getEdge( 2 ).setTwin( faces[ 0 ].getEdge( j ) );

				// join face[ i ] with face[ i + 1 ], 1 <= i <= 3

				faces[ i + 1 ].getEdge( 1 ).setTwin( faces[ j + 1 ].getEdge( 0 ) );

			}

		} else {

			// the face is able to see the point so 'plane.normal' is pointing inside the tetrahedron

			faces.push(
				Face.create( v0, v2, v1 ),
				Face.create( v3, v0, v1 ),
				Face.create( v3, v1, v2 ),
				Face.create( v3, v2, v0 )
			);

			// set the twin edge

			for ( let i = 0; i < 3; i ++ ) {

				const j = ( i + 1 ) % 3;

				// join face[ i ] i > 0, with the first face

				faces[ i + 1 ].getEdge( 2 ).setTwin( faces[ 0 ].getEdge( ( 3 - i ) % 3 ) );

				// join face[ i ] with face[ i + 1 ]

				faces[ i + 1 ].getEdge( 0 ).setTwin( faces[ j + 1 ].getEdge( 1 ) );

			}

		}

		// the initial hull is the tetrahedron

		for ( let i = 0; i < 4; i ++ ) {

			this.faces.push( faces[ i ] );

		}

		// initial assignment of vertices to the faces of the tetrahedron

		for ( let i = 0, l = vertices.length; i < l; i ++ ) {

			const vertex = vertices[ i ];

			if ( vertex !== v0 && vertex !== v1 && vertex !== v2 && vertex !== v3 ) {

				maxDistance = this.tolerance;
				let maxFace = null;

				for ( let j = 0; j < 4; j ++ ) {

					const distance = this.faces[ j ].distanceToPoint( vertex.point );

					if ( distance > maxDistance ) {

						maxDistance = distance;
						maxFace = this.faces[ j ];

					}

				}

				if ( maxFace !== null ) {

					this.addVertexToFace( vertex, maxFace );

				}

			}

		}

		return this;

	}

	// Removes inactive faces

	reindexFaces() {

		const activeFaces = [];

		for ( let i = 0; i < this.faces.length; i ++ ) {

			const face = this.faces[ i ];

			if ( face.mark === Visible ) {

				activeFaces.push( face );

			}

		}

		this.faces = activeFaces;

		return this;

	}

	// Finds the next vertex to create faces with the current hull

	nextVertexToAdd() {

		// if the 'assigned' list of vertices is empty, no vertices are left. return with 'undefined'

		if ( this.assigned.isEmpty() === false ) {

			let eyeVertex, maxDistance = 0;

			// grap the first available face and start with the first visible vertex of that face

			const eyeFace = this.assigned.first().face;
			let vertex = eyeFace.outside;

			// now calculate the farthest vertex that face can see

			do {

				const distance = eyeFace.distanceToPoint( vertex.point );

				if ( distance > maxDistance ) {

					maxDistance = distance;
					eyeVertex = vertex;

				}

				vertex = vertex.next;

			} while ( vertex !== null && vertex.face === eyeFace );

			return eyeVertex;

		}

	}

	// Computes a chain of half edges in CCW order called the 'horizon'.
	// For an edge to be part of the horizon it must join a face that can see
	// 'eyePoint' and a face that cannot see 'eyePoint'.

	computeHorizon( eyePoint, crossEdge, face, horizon ) {

		// moves face's vertices to the 'unassigned' vertex list

		this.deleteFaceVertices( face );

		face.mark = Deleted;

		let edge;

		if ( crossEdge === null ) {

			edge = crossEdge = face.getEdge( 0 );

		} else {

			// start from the next edge since 'crossEdge' was already analyzed
			// (actually 'crossEdge.twin' was the edge who called this method recursively)

			edge = crossEdge.next;

		}

		do {

			const twinEdge = edge.twin;
			const oppositeFace = twinEdge.face;

			if ( oppositeFace.mark === Visible ) {

				if ( oppositeFace.distanceToPoint( eyePoint ) > this.tolerance ) {

					// the opposite face can see the vertex, so proceed with next edge

					this.computeHorizon( eyePoint, twinEdge, oppositeFace, horizon );

				} else {

					// the opposite face can't see the vertex, so this edge is part of the horizon

					horizon.push( edge );

				}

			}

			edge = edge.next;

		} while ( edge !== crossEdge );

		return this;

	}

	// Creates a face with the vertices 'eyeVertex.point', 'horizonEdge.tail' and 'horizonEdge.head' in CCW order

	addAdjoiningFace( eyeVertex, horizonEdge ) {

		// all the half edges are created in ccw order thus the face is always pointing outside the hull

		const face = Face.create( eyeVertex, horizonEdge.tail(), horizonEdge.head() );

		this.faces.push( face );

		// join face.getEdge( - 1 ) with the horizon's opposite edge face.getEdge( - 1 ) = face.getEdge( 2 )

		face.getEdge( - 1 ).setTwin( horizonEdge.twin );

		return face.getEdge( 0 ); // the half edge whose vertex is the eyeVertex


	}

	//  Adds 'horizon.length' faces to the hull, each face will be linked with the
	//  horizon opposite face and the face on the left/right

	addNewFaces( eyeVertex, horizon ) {

		this.newFaces = [];

		let firstSideEdge = null;
		let previousSideEdge = null;

		for ( let i = 0; i < horizon.length; i ++ ) {

			const horizonEdge = horizon[ i ];

			// returns the right side edge

			const sideEdge = this.addAdjoiningFace( eyeVertex, horizonEdge );

			if ( firstSideEdge === null ) {

				firstSideEdge = sideEdge;

			} else {

				// joins face.getEdge( 1 ) with previousFace.getEdge( 0 )

				sideEdge.next.setTwin( previousSideEdge );

			}

			this.newFaces.push( sideEdge.face );
			previousSideEdge = sideEdge;

		}

		// perform final join of new faces

		firstSideEdge.next.setTwin( previousSideEdge );

		return this;

	}

	// Adds a vertex to the hull

	addVertexToHull( eyeVertex ) {

		const horizon = [];

		this.unassigned.clear();

		// remove 'eyeVertex' from 'eyeVertex.face' so that it can't be added to the 'unassigned' vertex list

		this.removeVertexFromFace( eyeVertex, eyeVertex.face );

		this.computeHorizon( eyeVertex.point, null, eyeVertex.face, horizon );

		this.addNewFaces( eyeVertex, horizon );

		// reassign 'unassigned' vertices to the new faces

		this.resolveUnassignedPoints( this.newFaces );

		return	this;

	}

	cleanup() {

		this.assigned.clear();
		this.unassigned.clear();
		this.newFaces = [];

		return this;

	}

	compute() {

		let vertex;

		this.computeInitialHull();

		// add all available vertices gradually to the hull

		while ( ( vertex = this.nextVertexToAdd() ) !== undefined ) {

			this.addVertexToHull( vertex );

		}

		this.reindexFaces();

		this.cleanup();

		return this;

	}

}

//

class Face {

	constructor() {

		this.normal = new Vector3();
		this.midpoint = new Vector3();
		this.area = 0;

		this.constant = 0; // signed distance from face to the origin
		this.outside = null; // reference to a vertex in a vertex list this face can see
		this.mark = Visible;
		this.edge = null;

	}

	static create( a, b, c ) {

		const face = new Face();

		const e0 = new HalfEdge( a, face );
		const e1 = new HalfEdge( b, face );
		const e2 = new HalfEdge( c, face );

		// join edges

		e0.next = e2.prev = e1;
		e1.next = e0.prev = e2;
		e2.next = e1.prev = e0;

		// main half edge reference

		face.edge = e0;

		return face.compute();

	}

	getEdge( i ) {

		let edge = this.edge;

		while ( i > 0 ) {

			edge = edge.next;
			i --;

		}

		while ( i < 0 ) {

			edge = edge.prev;
			i ++;

		}

		return edge;

	}

	compute() {

		const a = this.edge.tail();
		const b = this.edge.head();
		const c = this.edge.next.head();

		_triangle.set( a.point, b.point, c.point );

		_triangle.getNormal( this.normal );
		_triangle.getMidpoint( this.midpoint );
		this.area = _triangle.getArea();

		this.constant = this.normal.dot( this.midpoint );

		return this;

	}

	distanceToPoint( point ) {

		return this.normal.dot( point ) - this.constant;

	}

}

// Entity for a Doubly-Connected Edge List (DCEL).

class HalfEdge {


	constructor( vertex, face ) {

		this.vertex = vertex;
		this.prev = null;
		this.next = null;
		this.twin = null;
		this.face = face;

	}

	head() {

		return this.vertex;

	}

	tail() {

		return this.prev ? this.prev.vertex : null;

	}

	length() {

		const head = this.head();
		const tail = this.tail();

		if ( tail !== null ) {

			return tail.point.distanceTo( head.point );

		}

		return - 1;

	}

	lengthSquared() {

		const head = this.head();
		const tail = this.tail();

		if ( tail !== null ) {

			return tail.point.distanceToSquared( head.point );

		}

		return - 1;

	}

	setTwin( edge ) {

		this.twin = edge;
		edge.twin = this;

		return this;

	}

}

// A vertex as a double linked list node.

class VertexNode {

	constructor( point ) {

		this.point = point;
		this.prev = null;
		this.next = null;
		this.face = null; // the face that is able to see this vertex

	}

}

// A double linked list that contains vertex nodes.

class VertexList {

	constructor() {

		this.head = null;
		this.tail = null;

	}

	first() {

		return this.head;

	}

	last() {

		return this.tail;

	}

	clear() {

		this.head = this.tail = null;

		return this;

	}

	// Inserts a vertex before the target vertex

	insertBefore( target, vertex ) {

		vertex.prev = target.prev;
		vertex.next = target;

		if ( vertex.prev === null ) {

			this.head = vertex;

		} else {

			vertex.prev.next = vertex;

		}

		target.prev = vertex;

		return this;

	}

	// Inserts a vertex after the target vertex

	insertAfter( target, vertex ) {

		vertex.prev = target;
		vertex.next = target.next;

		if ( vertex.next === null ) {

			this.tail = vertex;

		} else {

			vertex.next.prev = vertex;

		}

		target.next = vertex;

		return this;

	}

	// Appends a vertex to the end of the linked list

	append( vertex ) {

		if ( this.head === null ) {

			this.head = vertex;

		} else {

			this.tail.next = vertex;

		}

		vertex.prev = this.tail;
		vertex.next = null; // the tail has no subsequent vertex

		this.tail = vertex;

		return this;

	}

	// Appends a chain of vertices where 'vertex' is the head.

	appendChain( vertex ) {

		if ( this.head === null ) {

			this.head = vertex;

		} else {

			this.tail.next = vertex;

		}

		vertex.prev = this.tail;

		// ensure that the 'tail' reference points to the last vertex of the chain

		while ( vertex.next !== null ) {

			vertex = vertex.next;

		}

		this.tail = vertex;

		return this;

	}

	// Removes a vertex from the linked list

	remove( vertex ) {

		if ( vertex.prev === null ) {

			this.head = vertex.next;

		} else {

			vertex.prev.next = vertex.next;

		}

		if ( vertex.next === null ) {

			this.tail = vertex.prev;

		} else {

			vertex.next.prev = vertex.prev;

		}

		return this;

	}

	// Removes a list of vertices whose 'head' is 'a' and whose 'tail' is b

	removeSubList( a, b ) {

		if ( a.prev === null ) {

			this.head = b.next;

		} else {

			a.prev.next = b.next;

		}

		if ( b.next === null ) {

			this.tail = a.prev;

		} else {

			b.next.prev = a.prev;

		}

		return this;

	}

	isEmpty() {

		return this.head === null;

	}

}


module.exports = { ConvexHull, Face, HalfEdge, VertexNode, VertexList, Vector3 };

  };
  __mods["core/math3d.js"] = function (module, exports, require) {
'use strict';
/* Pure-JS hard-surface primitives ported from backend/hard_surface.py.
 * Meshes are kept as flat unindexed triangle positions (Float32Array, xyz * 3 per tri)
 * so normals are per-face and hard edges stay crisp. No DOM / Node dependencies.
 */
const { ConvexHull, Vector3 } = require("core/convex_hull.js");

function hull(points) {
  const vs = points.map((p) => new Vector3(p[0], p[1], p[2]));
  const ch = new ConvexHull().setFromPoints(vs);
  const out = [];
  const faces = ch.faces;
  for (let i = 0; i < faces.length; i++) {
    const face = faces[i];
    const poly = [];
    let edge = face.edge;
    let guard = 0;
    do {
      const p = edge.head().point;
      poly.push(p);
      edge = edge.next;
      guard++;
    } while (edge !== face.edge && guard < 32);
    // QuickHull faces are normally triangles; fan-triangulate defensively if a polygon shows up.
    for (let k = 1; k + 1 < poly.length; k++) {
      const a = poly[0], b = poly[k], c = poly[k + 1];
      out.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
    }
  }
  return { pos: new Float32Array(out) };
}

function box(w, h, d, chamfer) {
  w = Number(w); h = Number(h); d = Number(d);
  let c = Math.max(0, Number(chamfer) || 0);
  c = Math.min(c, 0.45 * Math.min(w, h, d));
  const hx = w / 2, hy = h / 2, hz = d / 2;
  const pts = [];
  if (c <= 1e-6) {
    for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) pts.push([sx * hx, sy * hy, sz * hz]);
  } else {
    for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) {
      pts.push([sx * (hx - c), sy * hy, sz * hz]);
      pts.push([sx * hx, sy * (hy - c), sz * hz]);
      pts.push([sx * hx, sy * hy, sz * (hz - c)]);
    }
  }
  return hull(pts);
}

function frustum(w0, d0, w1, d1, h) {
  const pts = [];
  for (const [w, d, y] of [[w0, d0, -h / 2], [w1, d1, h / 2]]) {
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) pts.push([sx * w / 2, y, sz * d / 2]);
  }
  return hull(pts);
}

function cyl(r, h, seg, rTop, axis) {
  seg = Math.max(6, Math.round(seg == null ? 20 : seg));
  const rt = Number(rTop == null ? r : rTop);
  const rb = Number(r);
  h = Number(h);
  const verts = [];
  for (let ring = 0; ring < 2; ring++) {
    const y = ring === 0 ? -h / 2 : h / 2;
    const rr = ring === 0 ? rb : rt;
    for (let a = 0; a < seg; a++) {
      const ang = (2 * Math.PI * a) / seg;
      verts.push([rr * Math.cos(ang), y, rr * Math.sin(ang)]);
    }
  }
  verts.push([0, -h / 2, 0]);
  verts.push([0, h / 2, 0]);
  const ciB = 2 * seg, ciT = 2 * seg + 1;
  const faces = [];
  for (let i = 0; i < seg; i++) {
    const j = (i + 1) % seg;
    const b0 = i, b1 = j, t0 = seg + i, t1 = seg + j;
    faces.push([b0, t1, b1]);
    faces.push([b0, t0, t1]);
    faces.push([ciB, b1, b0]);
    faces.push([ciT, t0, t1]);
  }
  let pos = new Float32Array(faces.length * 9);
  let k = 0;
  for (const f of faces) {
    for (const vi of f) {
      const v = verts[vi];
      pos[k++] = v[0]; pos[k++] = v[1]; pos[k++] = v[2];
    }
  }
  let mesh = { pos };
  if (axis === 'x') mesh = xform(mesh, 0, 0, 0, 0, 0, -90);
  else if (axis === 'z') mesh = xform(mesh, 0, 0, 0, 90, 0, 0);
  return mesh;
}

// trimesh.transformations.euler_matrix(rx, ry, rz, 'sxyz') == Rz * Ry * Rx (extrinsic xyz).
function rotationMatrix(rx, ry, rz) {
  const ax = (rx * Math.PI) / 180, ay = (ry * Math.PI) / 180, az = (rz * Math.PI) / 180;
  const cx = Math.cos(ax), sx = Math.sin(ax);
  const cy = Math.cos(ay), sy = Math.sin(ay);
  const cz = Math.cos(az), sz = Math.sin(az);
  // Rz * Ry * Rx
  return [
    cz * cy, cz * sy * sx - sz * cx, cz * sy * cx + sz * sx,
    sz * cy, sz * sy * sx + cz * cx, sz * sy * cx - cz * sx,
    -sy, cy * sx, cy * cx,
  ];
}

function xform(mesh, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) {
  const src = mesh.pos;
  const out = new Float32Array(src.length);
  const hasRot = rx || ry || rz;
  if (!hasRot) {
    for (let i = 0; i < src.length; i += 3) {
      out[i] = src[i] + x; out[i + 1] = src[i + 1] + y; out[i + 2] = src[i + 2] + z;
    }
    return { pos: out };
  }
  const R = rotationMatrix(rx, ry, rz);
  for (let i = 0; i < src.length; i += 3) {
    const px = src[i], py = src[i + 1], pz = src[i + 2];
    out[i] = R[0] * px + R[1] * py + R[2] * pz + x;
    out[i + 1] = R[3] * px + R[4] * py + R[5] * pz + y;
    out[i + 2] = R[6] * px + R[7] * py + R[8] * pz + z;
  }
  return { pos: out };
}

function flatNormals(pos) {
  const n = new Float32Array(pos.length);
  for (let i = 0; i < pos.length; i += 9) {
    const ax = pos[i + 3] - pos[i], ay = pos[i + 4] - pos[i + 1], az = pos[i + 5] - pos[i + 2];
    const bx = pos[i + 6] - pos[i], by = pos[i + 7] - pos[i + 1], bz = pos[i + 8] - pos[i + 2];
    let nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx;
    const len = Math.hypot(nx, ny, nz) || 1;
    nx /= len; ny /= len; nz /= len;
    n[i] = n[i + 3] = n[i + 6] = nx;
    n[i + 1] = n[i + 4] = n[i + 7] = ny;
    n[i + 2] = n[i + 5] = n[i + 8] = nz;
  }
  return n;
}

function bounds(pos) {
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (let i = 0; i < pos.length; i += 3) {
    const x = pos[i], y = pos[i + 1], z = pos[i + 2];
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
    if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
  }
  return { min: [minX, minY, minZ], max: [maxX, maxY, maxZ] };
}

function trisOf(mesh) { return mesh.pos.length / 9; }

module.exports = { hull, box, frustum, cyl, xform, flatNormals, bounds, trisOf, rotationMatrix };

  };
  __mods["core/config.js"] = function (module, exports, require) {
'use strict';
/* Shared catalog for Tank Studio (Douyin native mini program prototype).
 * Mirrors backend/mecha_tank_model.py PARAMS / PRESETS / MATERIALS and showroom metadata.
 */

const PARAM_ORDER = [
  'hull_len', 'hull_w', 'hull_h', 'armor_thick', 'bevel',
  'track_h', 'wheel_count', 'skirt',
  'turret_scale', 'wedge_taper', 'dome_bulge', 'dome_mg',
  'barrel_len', 'missile_pod', 'dozer',
];

const PARAMS = {
  hull_len:     { group: 'hull',    label: '车体长',     min: 5.00, max: 11.00, step: 0.10,  def: 7.60, unit: 'm', digits: 2 },
  hull_w:       { group: 'hull',    label: '车体宽',     min: 2.80, max: 5.00,  step: 0.05,  def: 3.40, unit: 'm', digits: 2 },
  hull_h:       { group: 'hull',    label: '车体高',     min: 1.00, max: 2.20,  step: 0.05,  def: 1.50, unit: 'm', digits: 2 },
  armor_thick:  { group: 'hull',    label: '装甲厚度',   min: 0.04, max: 0.20,  step: 0.005, def: 0.10, unit: 'm', digits: 3 },
  bevel:        { group: 'hull',    label: '倒角 / 折边', min: 0.008, max: 0.055, step: 0.002, def: 0.024, unit: 'm', digits: 3 },
  track_h:      { group: 'running', label: '履带高',     min: 0.70, max: 1.50,  step: 0.05,  def: 1.05, unit: 'm', digits: 2 },
  wheel_count:  { group: 'running', label: '负重轮数',   min: 5,    max: 8,     step: 1,     def: 6,    unit: '个', digits: 0 },
  skirt:        { group: 'running', label: '侧裙甲覆盖', min: 0.00, max: 1.00,  step: 0.05,  def: 0.80, unit: '', digits: 2 },
  turret_scale: { group: 'turret',  label: '炮塔大小',   min: 0.70, max: 1.40,  step: 0.02,  def: 1.00, unit: '×', digits: 2 },
  wedge_taper:  { group: 'turret',  label: '炮塔顶收窄', min: 0.64, max: 0.94,  step: 0.02,  def: 0.78, unit: '×', digits: 2, slot: 'turret', option: 'wedge' },
  dome_bulge:   { group: 'turret',  label: '圆顶鼓度',   min: 0.45, max: 0.60,  step: 0.005, def: 0.525, unit: '×', digits: 3, slot: 'turret', option: 'dome' },
  dome_mg:      { group: 'turret',  label: '车长高射机枪', min: 0.00, max: 1.00, step: 0.05,  def: 1.00, unit: '', digits: 2, slot: 'turret', option: 'dome' },
  barrel_len:   { group: 'turret',  label: '主炮长度',   min: 2.60, max: 6.80,  step: 0.10,  def: 4.40, unit: 'm', digits: 2 },
  missile_pod:  { group: 'turret',  label: '炮塔导弹巢', min: 0.00, max: 1.00,  step: 0.05,  def: 0.65, unit: '', digits: 2 },
  dozer:        { group: 'turret',  label: '前推土铲',   min: 0.00, max: 1.00,  step: 0.05,  def: 0.45, unit: '', digits: 2 },
};

const DEFAULT_PARAMS = {};
for (const k of PARAM_ORDER) DEFAULT_PARAMS[k] = PARAMS[k].def;

const PRESETS = {
  battle: {
    label: '主战坦克 · 基准',
    short: '主战',
    note: '均衡履带主战坦克：标准车体、六负重轮、侧裙甲、主炮、小导弹巢与半收推土铲。',
    values: {},
  },
  light: {
    label: '轻坦突击型',
    short: '轻坦',
    note: '短车身、窄车宽、薄甲小炮塔与短炮，五负重轮，去掉导弹巢与推土铲。',
    values: {
      hull_len: 6.40, hull_w: 2.90, hull_h: 1.25,
      armor_thick: 0.065, bevel: 0.016,
      track_h: 0.85, wheel_count: 5, skirt: 0.25,
      turret_scale: 0.82, barrel_len: 3.60,
      missile_pod: 0.0, dozer: 0.0,
    },
  },
  siege: {
    label: '重装攻城型',
    short: '重装',
    note: '加长加宽重甲车体、八负重轮与全高裙甲，大炮塔 + 长主炮，满导弹巢与全尺寸推土铲。',
    values: {
      hull_len: 9.40, hull_w: 4.30, hull_h: 1.90,
      armor_thick: 0.16, bevel: 0.034,
      track_h: 1.30, wheel_count: 8, skirt: 1.0,
      turret_scale: 1.32, barrel_len: 6.00,
      missile_pod: 1.0, dozer: 1.0,
    },
  },
};

const MATERIALS = {
  armor:   { label: '主装甲 · 浅钢', rgb: [212, 220, 230], metallic: 0.42, roughness: 0.42 },
  armor2:  { label: '副装甲 · 藏蓝', rgb: [48, 68, 94],    metallic: 0.55, roughness: 0.38 },
  frame:   { label: '内构 · 深灰',   rgb: [40, 45, 55],    metallic: 0.72, roughness: 0.38 },
  metal:   { label: '金属关节',      rgb: [148, 158, 172], metallic: 0.86, roughness: 0.28 },
  accent:  { label: '警示 · 琥珀',   rgb: [236, 152, 46],  metallic: 0.40, roughness: 0.36 },
  accent2: { label: '涂装 · 朱红',   rgb: [188, 56, 50],   metallic: 0.35, roughness: 0.42 },
  glow:    { label: '传感 · 冷光',   rgb: [86, 214, 245],  metallic: 0.10, roughness: 0.22, glow: true },
};

const MAT_ORDER = ['armor', 'armor2', 'frame', 'metal', 'accent', 'accent2', 'glow'];

const PARAM_GROUPS = [
  { id: 'hull', label: '车体 / 装甲' },
  { id: 'running', label: '履带 / 行走' },
  { id: 'turret', label: '炮塔 / 武装' },
];

const MODULE_SLOTS = {
  turret: {
    label: '炮塔底模',
    default: 'wedge',
    options: [
      { id: 'wedge', label: '楔形炮塔', module: 'turret_wedge' },
      { id: 'dome', label: '圆顶炮塔', module: 'turret_dome' },
    ],
  },
};

const MAIN_PARTS = {
  hull:    { label: '车体 · 装甲', short: '车体' },
  running: { label: '行走系统 · 履带', short: '行走' },
  turret:  { label: '炮塔', short: '炮塔' },
  gun:     { label: '主炮', short: '主炮' },
  addons:  { label: '附件', short: '附件' },
};

const LABEL_DEFS = [
  { key: 'hull', main: 'hull', label: '车体 · 装甲', gid: 'hull', frac: 0.58, off: [0, 0.05, 0] },
  { key: 'running', main: 'running', label: '行走系统 · 履带', gid: ['running.skirt.R', 'running.fender.R', 'running.track.R', 'running.wheel.R'], frac: 0.5, off: [0.04, 0.03, 0] },
  { key: 'turret', main: 'turret', label: '炮塔', gid: ['turret.roof', 'turret'], frac: 1.0, off: [0, 0.08, 0] },
  { key: 'gun', main: 'gun', label: '主炮', gid: ['gun.barrel', 'gun', 'gun.mantlet'], frac: 0.55, off: [0, 0.08, 0] },
  { key: 'addon.missile', main: 'addons', label: '导弹巢', gid: 'addon.missile', frac: 0.78, off: [0, 0.07, 0] },
  { key: 'addon.dozer', main: 'addons', label: '推土铲', gid: 'addon.dozer', frac: 0.55, off: [0, 0, 0] },
];

const VIEW_DIRS = {
  front: [0, 0.015, 1],
  side: [1, 0.015, 0],
  tq: [0.70, 0.26, 0.88],
  top: [0, 1, 0.025],
};

const EXPLODE_VEC = {
  'running.track.': (sg) => [sg * 0.98, 0, 0],
  'running.wheel.': (sg) => [sg * 0.62, 0, 0],
  'running.idler.': (sg) => [sg * 0.68, 0.02, 0.15],
  'running.sprocket.': (sg) => [sg * 0.68, 0.02, -0.15],
  'running.roller.': (sg) => [sg * 0.46, 0.10, 0],
  'running.skirt.': (sg) => [sg * 1.30, 0.05, 0],
  'running.fender.': (sg) => [sg * 1.30, 0.05, 0],
  'hull.side.': (sg) => [sg * 0.58, 0.22, 0],
  'turret.cheek.': (sg) => [sg * 0.42, 1.05, 0.06],
  'hull': () => [0, 0, 0],
  'hull.glacis': () => [0, 0.38, 1.05],
  'hull.engine': () => [0, 0.85, -0.48],
  'hull.rear': () => [0, 0.05, -0.70],
  'turret': () => [0, 1.05, -0.08],
  'turret.roof': () => [0, 1.57, -0.05],
  'turret.bustle': () => [0, 1.05, -0.52],
  'gun': () => [0, 1.05, 0.35],
  'gun.mantlet': () => [0, 1.05, 0.35],
  'gun.barrel': () => [0, 1.20, 1.70],
  'addon.missile': () => [-0.42, 1.62, -0.22],
  'addon.dozer': () => [0, 0.06, 1.55],
};

function explodeVec(gid) {
  const sg = gid.endsWith('.R') ? 1 : (gid.endsWith('.L') ? -1 : 0);
  if (gid.startsWith('running.track.')) return [sg * 0.98, 0, 0];
  if (gid.startsWith('running.wheel.')) return [sg * 0.62, 0, 0];
  if (gid.startsWith('running.idler.')) return [sg * 0.68, 0.02, 0.15];
  if (gid.startsWith('running.sprocket.')) return [sg * 0.68, 0.02, -0.15];
  if (gid.startsWith('running.roller.')) return [sg * 0.46, 0.10, 0];
  if (gid.startsWith('running.skirt.') || gid.startsWith('running.fender.')) return [sg * 1.30, 0.05, 0];
  if (gid === 'hull') return [0, 0, 0];
  if (gid === 'hull.glacis') return [0, 0.38, 1.05];
  if (gid.startsWith('hull.side.')) return [sg * 0.58, 0.22, 0];
  if (gid === 'hull.engine') return [0, 0.85, -0.48];
  if (gid === 'hull.rear') return [0, 0.05, -0.70];
  if (gid === 'turret') return [0, 1.05, -0.08];
  if (gid === 'turret.roof') return [0, 1.57, -0.05];
  if (gid.startsWith('turret.cheek.')) return [sg * 0.42, 1.05, 0.06];
  if (gid === 'turret.bustle') return [0, 1.05, -0.52];
  if (gid === 'gun' || gid === 'gun.mantlet') return [0, 1.05, 0.35];
  if (gid === 'gun.barrel') return [0, 1.20, 1.70];
  if (gid === 'addon.missile') return [-0.42, 1.62, -0.22];
  if (gid === 'addon.dozer') return [0, 0.06, 1.55];
  return [0, 0, 0];
}

function mainPartOfGroup(g) {
  if (!g) return null;
  if (g === 'hull' || g.startsWith('hull.')) return 'hull';
  if (g === 'turret' || g.startsWith('turret.')) return 'turret';
  if (g === 'gun' || g.startsWith('gun.')) return 'gun';
  if (g.startsWith('running')) return 'running';
  if (g.startsWith('addon')) return 'addons';
  return 'other';
}

function roundTo(v, digits) {
  const m = Math.pow(10, digits || 0);
  return Math.round((v + Number.EPSILON) * m) / m;
}

function normalizeParams(raw) {
  raw = raw && typeof raw === 'object' ? raw : {};
  const out = {};
  for (const key of PARAM_ORDER) {
    const spec = PARAMS[key];
    let val = parseFloat(raw[key]);
    if (!isFinite(val)) val = spec.def;
    val = Math.max(spec.min, Math.min(spec.max, val));
    out[key] = roundTo(val, spec.digits);
  }
  return out;
}

function presetParams(id) {
  const p = PRESETS[id] || PRESETS.battle;
  return normalizeParams(Object.assign({}, DEFAULT_PARAMS, p.values || {}));
}

function detectPreset(params, turretOption) {
  if (turretOption && turretOption !== 'wedge') return 'custom';
  const norm = normalizeParams(params);
  for (const pid of Object.keys(PRESETS)) {
    const vals = presetParams(pid);
    let same = true;
    for (const k of PARAM_ORDER) { if (vals[k] !== norm[k]) { same = false; break; } }
    if (same) return pid;
  }
  return 'custom';
}

function visibleParamKeys(turretOption) {
  return PARAM_ORDER.filter((k) => {
    const spec = PARAMS[k];
    return !spec.slot || spec.option === turretOption;
  });
}

module.exports = {
  PARAM_ORDER, PARAMS, DEFAULT_PARAMS, PRESETS, MATERIALS, MAT_ORDER,
  PARAM_GROUPS, MODULE_SLOTS, MAIN_PARTS, LABEL_DEFS, VIEW_DIRS, EXPLODE_VEC,
  explodeVec, mainPartOfGroup, normalizeParams, presetParams, detectPreset,
  visibleParamKeys, roundTo,
};

  };
  __mods["core/paint.js"] = function (module, exports, require) {
'use strict';
/* Shared paint / recolor state for the Douyin miniapp, H5 exporter and dev preview.
 * Same palette, presets and resolution order as the Web /mecha-tank tool:
 *   part override > group(+material) override > material slot > preset > default.
 * Stored state is plain JSON so it can be persisted locally and signed into export grants.
 */
const cfg = require("core/config.js");

function rgbToHex(rgb) {
  const list = rgb || [160, 160, 160];
  return '#' + list.slice(0, 3).map((v) => {
    const c = Math.max(0, Math.min(255, Math.round(Number(v) || 0)));
    return (c < 16 ? '0' : '') + c.toString(16);
  }).join('');
}

const MAT_SHORT = {
  armor: '主装甲',
  armor2: '副装甲',
  frame: '内构',
  metal: '金属',
  accent: '警示',
  accent2: '涂装',
  glow: '传感',
};

const DEFAULT_HEX = {};
const MAT_SLOTS = [];
for (const k of cfg.MAT_ORDER) {
  const spec = cfg.MATERIALS[k] || { rgb: [160, 160, 160], label: k };
  DEFAULT_HEX[k] = rgbToHex(spec.rgb);
  MAT_SLOTS.push({
    id: k,
    label: spec.label || k,
    short: MAT_SHORT[k] || k,
    defaultHex: DEFAULT_HEX[k],
  });
}

const COLOR_PRESETS = [
  { id: 'default', label: '默认 · 钢甲藏蓝', colors: {} },
  {
    id: 'desert', label: '沙漠迷彩',
    colors: {
      armor: '#d6c39a', armor2: '#8c744f', frame: '#4c4437',
      metal: '#b4a78d', accent: '#e09a32', accent2: '#a24c2e', glow: '#ffd27a',
    },
  },
  {
    id: 'forest', label: '丛林迷彩',
    colors: {
      armor: '#8a9a70', armor2: '#3f5238', frame: '#2a3127',
      metal: '#8f9b84', accent: '#d9a53c', accent2: '#a54633', glow: '#9df08a',
    },
  },
  {
    id: 'winter', label: '雪地数码',
    colors: {
      armor: '#e9eef4', armor2: '#9fb1c4', frame: '#4f5a67',
      metal: '#c4ccd6', accent: '#e6a43a', accent2: '#b74a44', glow: '#7fe0ff',
    },
  },
  {
    id: 'night', label: '夜色突击',
    colors: {
      armor: '#4d5866', armor2: '#202b38', frame: '#11161d',
      metal: '#6f7a88', accent: '#f2a035', accent2: '#b5382f', glow: '#67e8f9',
    },
  },
  {
    id: 'parade', label: '仪仗红金',
    colors: {
      armor: '#d8cbb4', armor2: '#8f2f27', frame: '#3a2a22',
      metal: '#c2a35a', accent: '#f0b640', accent2: '#c93a2e', glow: '#ffcf7a',
    },
  },
];

const SWATCHES = [
  '#d4dce6', '#9aa9bc', '#46566b', '#1f2630',
  '#30445e', '#d6c39a', '#8c744f', '#3f5238',
  '#6f8a5a', '#ec982e', '#bc3832', '#e05a47',
  '#e6c15a', '#3468d6', '#56d6f5', '#8e6cd6',
];

const PRESET_BY_ID = {};
for (const p of COLOR_PRESETS) PRESET_BY_ID[p.id] = p;

function normHex(v) {
  if (typeof v !== 'string') return null;
  let s = v.trim().toLowerCase();
  if (!s) return null;
  if (s.charAt(0) !== '#') s = '#' + s;
  if (!/^#[0-9a-f]{6}$/.test(s)) return null;
  return s;
}

function hexNoHash(v) {
  const h = normHex(v);
  return h ? h.slice(1) : '';
}

function clone(v) {
  return JSON.parse(JSON.stringify(v));
}

function defaultPaint() {
  return { paletteId: 'default', materialColors: {}, groupColors: [], partColors: {} };
}

function getPreset(id) {
  return PRESET_BY_ID[id] || COLOR_PRESETS[0];
}

function presetColors(id) {
  return getPreset(id).colors || {};
}

function normalizePaint(raw) {
  const out = defaultPaint();
  if (!raw || typeof raw !== 'object') return out;
  const pid = raw.paletteId !== undefined ? raw.paletteId : raw.pal;
  if (PRESET_BY_ID[pid]) out.paletteId = pid;
  const mats = raw.materialColors && typeof raw.materialColors === 'object' ? raw.materialColors : (raw.mat && typeof raw.mat === 'object' ? raw.mat : null);
  if (mats) {
    for (const k of cfg.MAT_ORDER) {
      const h = normHex(mats[k]);
      if (h) out.materialColors[k] = h;
    }
  }
  const grp = Array.isArray(raw.groupColors) ? raw.groupColors : (Array.isArray(raw.grp) ? raw.grp : []);
  const seen = {};
  for (const item of grp) {
    if (out.groupColors.length >= 96) break;
    if (!item) continue;
    let g, m, h;
    if (Array.isArray(item)) { g = item[0]; m = item[1]; h = item[2]; }
    else { g = item.g; m = item.m; h = item.h !== undefined ? item.h : item.hex; }
    if (typeof g !== 'string' || !g || g.length > 64) continue;
    if (!cfg.MATERIALS[m]) continue;
    h = normHex(h);
    if (!h) continue;
    const key = g + '\u0001' + m;
    if (seen[key] !== undefined) { out.groupColors[seen[key]].h = h; continue; }
    seen[key] = out.groupColors.length;
    out.groupColors.push({ g: g, m: m, h: h });
  }
  const pc = raw.partColors && typeof raw.partColors === 'object' ? raw.partColors : (raw.part && typeof raw.part === 'object' ? raw.part : null);
  if (pc) {
    const entries = Array.isArray(pc) ? pc : Object.keys(pc).map((k) => ({ id: k, h: pc[k] }));
    let count = 0;
    for (const it of entries) {
      if (count >= 400) break;
      let id, h;
      if (Array.isArray(it)) { id = it[0]; h = it[1]; }
      else if (it && typeof it === 'object') { id = it.id; h = it.h !== undefined ? it.h : it.hex; }
      else continue;
      id = String(id);
      if (!/^\d{1,6}$/.test(id)) continue;
      h = normHex(h);
      if (!h) continue;
      out.partColors[id] = h;
      count++;
    }
  }
  return out;
}

function hasBlockOverrides(p) {
  if (!p) return false;
  return !!((p.groupColors && p.groupColors.length) || (p.partColors && Object.keys(p.partColors).length));
}

function clearBlockOverrides(p) {
  const n = normalizePaint(p);
  n.groupColors = [];
  n.partColors = {};
  return n;
}

function isDirty(p) {
  const n = normalizePaint(p);
  return n.paletteId !== 'default' || Object.keys(n.materialColors).length > 0 || hasBlockOverrides(n);
}

function effectiveMatHex(p, matKey) {
  const n = p || defaultPaint();
  if (n.materialColors && n.materialColors[matKey]) return n.materialColors[matKey];
  const preset = presetColors(n.paletteId);
  const ph = normHex(preset[matKey]);
  if (ph) return ph;
  return DEFAULT_HEX[matKey] || '#888888';
}

function findGroupRule(p, part) {
  if (!p || !p.groupColors) return null;
  for (let i = p.groupColors.length - 1; i >= 0; i--) {
    const r = p.groupColors[i];
    if (r.g === part.group && r.m === part.mat) return r.h;
  }
  return null;
}

function effectivePartHex(p, part) {
  if (!part) return '#888888';
  const n = p || defaultPaint();
  const k = String(part.id);
  if (n.partColors && n.partColors[k]) return n.partColors[k];
  const gh = findGroupRule(n, part);
  if (gh) return gh;
  return effectiveMatHex(n, part.mat);
}

function choosePalette(p, id) {
  const pid = PRESET_BY_ID[id] ? id : 'default';
  return { paletteId: pid, materialColors: {}, groupColors: [], partColors: {} };
}

function setMaterialColorSlot(p, matKey, hex, partsMeta) {
  const h = normHex(hex);
  const n = normalizePaint(p);
  if (!cfg.MATERIALS[matKey] || !h) return n;
  n.materialColors[matKey] = h;
  n.groupColors = n.groupColors.filter((r) => r.m !== matKey);
  if (Array.isArray(partsMeta) && partsMeta.length) {
    const ids = {};
    for (const prt of partsMeta) if (prt.mat === matKey) ids[String(prt.id)] = true;
    for (const id of Object.keys(n.partColors)) if (ids[id]) delete n.partColors[id];
  }
  return n;
}

function applyPartColor(p, part, scope, hex, partsMeta) {
  const h = normHex(hex);
  const n = normalizePaint(p);
  if (!part || !h) return n;
  const id = String(part.id);
  if (scope === 'mat') return setMaterialColorSlot(n, part.mat, h, partsMeta);
  if (scope === 'group') {
    if (Array.isArray(partsMeta) && partsMeta.length) {
      for (const prt of partsMeta) {
        if (prt.group === part.group && prt.mat === part.mat) delete n.partColors[String(prt.id)];
      }
    } else {
      delete n.partColors[id];
    }
    n.groupColors = n.groupColors.filter((r) => !(r.g === part.group && r.m === part.mat));
    n.groupColors.push({ g: part.group, m: part.mat, h: h });
    return n;
  }
  n.partColors[id] = h;
  return n;
}

function serializePayload(p) {
  const n = normalizePaint(p);
  const c = {};
  if (n.paletteId !== 'default') c.pal = n.paletteId;
  const mat = {};
  let anyMat = false;
  for (const k of Object.keys(n.materialColors)) {
    mat[k] = hexNoHash(n.materialColors[k]);
    anyMat = true;
  }
  if (anyMat) c.mat = mat;
  if (n.groupColors.length) c.grp = n.groupColors.map((r) => [r.g, r.m, hexNoHash(r.h)]);
  const partIds = Object.keys(n.partColors);
  if (partIds.length) {
    const pm = {};
    for (const id of partIds) pm[id] = hexNoHash(n.partColors[id]);
    c.part = pm;
  }
  if (!c.pal && !c.mat && !c.grp && !c.part) return null;
  return c;
}

function fromPayload(c) {
  if (!c || typeof c !== 'object') return defaultPaint();
  return normalizePaint({ paletteId: c.pal, materialColors: c.mat, groupColors: c.grp, partColors: c.part });
}

function serializeLocal(p) {
  const n = normalizePaint(p);
  return { paletteId: n.paletteId, materialColors: n.materialColors };
}

function pushUndo(undoList, p) {
  undoList.push(clone(normalizePaint(p)));
  if (undoList.length > 40) undoList.shift();
}

module.exports = {
  MAT_SLOTS,
  MAT_SHORT,
  DEFAULT_HEX,
  COLOR_PRESETS,
  SWATCHES,
  normHex,
  hexNoHash,
  clone,
  defaultPaint,
  getPreset,
  presetColors,
  normalizePaint,
  hasBlockOverrides,
  clearBlockOverrides,
  isDirty,
  effectiveMatHex,
  effectivePartHex,
  choosePalette,
  setMaterialColorSlot,
  applyPartColor,
  serializePayload,
  fromPayload,
  serializeLocal,
  pushUndo,
};

  };
  __mods["core/tank.js"] = function (module, exports, require) {
'use strict';
/* Pure-JS tank geometry core — direct port of backend/tank_assembly/*.py.
 * Outputs merged (group, material) flat-shaded meshes for the showroom viewer and
 * exact same triangle / part counts as the Python backend (verified in tests/parity.js).
 */
const hs = require("core/math3d.js");
const cfg = require("core/config.js");

const D2R = Math.PI / 180;
const R2D = 180 / Math.PI;
function rad(deg) { return deg * D2R; }
function deg(r) { return r * R2D; }
function hypot(a, b) { return Math.sqrt(a * a + b * b); }
function d2(x) { return x < 10 ? '0' + x : String(x); }

function makeAdder(parts, defaultGroup) {
  return function add(name, mesh, mat, x, y, z, rx, ry, rz, group) {
    if (x === undefined) x = 0; if (y === undefined) y = 0; if (z === undefined) z = 0;
    if (rx === undefined) rx = 0; if (ry === undefined) ry = 0; if (rz === undefined) rz = 0;
    const p = { name, mesh: hs.xform(mesh, x, y, z, rx, ry, rz), mat };
    const g = group === undefined ? defaultGroup : group;
    if (g) p.group = g;
    parts.push(p);
  };
}

// ---------------------------------------------------------------- hull_wedge
function buildHullWedge(P) {
  const L = P.hull_len, W = P.hull_w, H = P.hull_h, TH = P.track_h, AT = P.armor_thick, B = P.bevel;
  const parts = [];
  const add = makeAdder(parts, null);

  const tw = Math.max(0.30, W * 0.19);
  const hw = Math.max(0.80, W - tw * 1.10);
  const tx = W / 2.0 - AT * 0.55 - tw / 2.0;
  const y0 = TH * 0.34;
  const deckY = y0 + H;

  const hullPts = [];
  const sections = [
    [y0, hw * 0.86, -L * 0.43, L * 0.42],
    [y0 + H * 0.30, hw * 1.00, -L * 0.50, L * 0.50],
    [y0 + H * 0.70, hw * 0.95, -L * 0.471, L * 0.374],
    [deckY, hw * 0.84, -L * 0.45, L * 0.28],
  ];
  for (const [yy, ww, z0, z1] of sections) {
    for (const sx of [-1, 1]) for (const zz of [z0, z1]) hullPts.push([sx * ww * 0.5, yy, zz]);
  }
  add('hull_core', hs.hull(hullPts), 'armor2');

  const glacisAng = deg(Math.atan2(0.70 * H, 0.22 * L));
  const ga = rad(glacisAng);
  const gC = Math.cos(ga), gS = Math.sin(ga);
  const gMidY = y0 + H * 0.65 + gC * AT * 0.5;
  const gMidZ = L * 0.39 + gS * AT * 0.5;
  const gLen = hypot(0.70 * H, 0.22 * L) * 0.92;
  add('glacis_plate', hs.box(hw * 0.66, AT * 1.7, gLen, B), 'armor', 0, gMidY, gMidZ, glacisAng, 0, 0, 'hull.glacis');

  function glacisPt(x, t, out) {
    return [
      x,
      y0 + H * (0.30 + 0.70 * t) + gC * out,
      L * (0.50 - 0.22 * t) + gS * out,
    ];
  }

  [0.30, 0.41, 0.52].forEach((t, i) => {
    const [px, py, pz] = glacisPt(0, t, AT * 1.72);
    add('spare_track_' + i, hs.box(hw * 0.44, AT * 0.55, Math.max(L * 0.018, 0.035), B * 0.25), 'metal', px, py, pz, glacisAng, 0, 0, 'hull.glacis');
  });

  {
    const [hx, hy, hz] = glacisPt(-hw * 0.19, 0.72, AT * 1.78);
    add('driver_hatch', hs.box(hw * 0.14, AT * 0.62, L * 0.050, B * 0.5), 'armor2', hx, hy, hz, glacisAng, 0, 0, 'hull.glacis');
    const [px, py, pz] = glacisPt(-hw * 0.19, 0.80, AT * 2.10);
    add('driver_periscope', hs.box(hw * 0.09, AT * 0.34, L * 0.016, B * 0.2), 'glow', px, py, pz, glacisAng, 0, 0, 'hull.glacis');
  }
  for (const sg of [-1, 1]) {
    const side = sg > 0 ? 'R' : 'L';
    const [lx, ly, lz] = glacisPt(sg * hw * 0.32, 0.68, AT * 1.75);
    add('headlight_housing_' + side, hs.box(AT * 1.7, AT * 1.2, AT * 1.05, B * 0.45), 'frame', lx, ly, lz, glacisAng, 0, 0, 'hull.glacis');
    const [lx2, ly2, lz2] = glacisPt(sg * hw * 0.32, 0.68, AT * 2.42);
    add('headlight_' + side, hs.box(AT * 1.35, AT * 0.42, AT * 0.48, B * 0.2), 'glow', lx2, ly2, lz2, glacisAng, 0, 0, 'hull.glacis');
  }

  const spW = tw * 0.56;
  const spH = H * 0.24;
  const spY = y0 + H * 0.78;
  const spZ = -L * 0.04;
  for (const sg of [-1, 1]) {
    const side = sg > 0 ? 'R' : 'L';
    const gSide = 'hull.side.' + side;
    add('sponson_' + side, hs.box(spW, spH, L * 0.86, B * 1.0), 'armor2', sg * (hw * 0.5 + spW * 0.38), spY, spZ, 0, 0, 0, gSide);
    add('sponson_plate_' + side, hs.box(AT * 0.95, spH * 0.56, L * 0.80, B * 0.8), 'armor', sg * (hw * 0.5 + spW * 0.80), spY, spZ, 0, 0, 0, gSide);
    [-L * 0.30, -L * 0.06, L * 0.18].forEach((zc, k) => {
      add('hull_side_plate_' + side + '_' + k, hs.box(AT * 1.0, H * 0.28, L * 0.19, B * 0.85), 'armor', sg * (hw * 0.5 + AT * 0.35), y0 + H * 0.47, zc, 0, 0, 0, gSide);
    });
    add('stowage_box_' + side, hs.box(spW * 0.62, AT * 1.15, L * 0.10, B * 0.5), 'frame', sg * (hw * 0.5 + spW * 0.42), spY + spH * 0.5 + AT * 0.55, -L * 0.24, 0, 0, 0, gSide);
    add('stowage_strap_' + side, hs.box(spW * 0.68, AT * 0.35, L * 0.018, B * 0.2), 'accent', sg * (hw * 0.5 + spW * 0.42), spY + spH * 0.5 + AT * 1.16, -L * 0.24, 0, 0, 0, gSide);
  }

  const engZ = -L * 0.33;
  const engLen = L * 0.14;
  const engW = hw * 0.62;
  add('engine_deck', hs.box(engW, AT * 0.65, engLen, B * 0.5), 'frame', 0, deckY + AT * 0.32, engZ, 0, 0, 0, 'hull.engine');
  for (let k = 0; k < 5; k++) {
    const zc = engZ - engLen * 0.36 + engLen * 0.72 * (k / 4.0);
    add('engine_slat_' + k, hs.box(engW * 0.90, AT * 0.30, Math.max(engLen * 0.07, 0.02), B * 0.2), 'metal', 0, deckY + AT * 0.70, zc, 0, 0, 0, 'hull.engine');
  }
  for (const sg of [-1, 1]) {
    const side = sg > 0 ? 'R' : 'L';
    add('exhaust_' + side, hs.box(hw * 0.16, AT * 1.0, L * 0.075, B * 0.5), 'frame', sg * hw * 0.38, deckY + AT * 0.55, -L * 0.29, 0, 0, 0, 'hull.engine');
    add('taillight_' + side, hs.box(hw * 0.045, H * 0.065, AT * 0.85, B * 0.3), 'accent2', sg * hw * 0.30, y0 + H * 0.56, -L * 0.492, 0, 0, 0, 'hull.rear');
    add('tow_hook_' + side, hs.box(AT * 0.85, H * 0.050, AT * 1.25, B * 0.3), 'metal', sg * hw * 0.24, y0 + H * 0.13, L * 0.475, 0, 0, 0, 'hull.glacis');
  }
  add('rear_panel', hs.box(hw * 0.72, H * 0.36, AT * 1.05, B * 0.9), 'armor2', 0, y0 + H * 0.43, -L * 0.488, 0, 0, 0, 'hull.rear');

  return {
    parts,
    anchors: { body_w: hw, track_w: tw, track_x: tx, belly_y: y0, deck_y: deckY, front_z: L * 0.50, rear_z: -L * 0.50 },
  };
}

// ---------------------------------------------------------------- running_torsion
function buildRunningTorsion(P, upstream) {
  const L = P.hull_len, W = P.hull_w, TH = P.track_h;
  const N = Math.round(P.wheel_count);
  const SK = P.skirt, AT = P.armor_thick, B = P.bevel;
  const hull = upstream.hull || {};
  const tw = hull.track_w, tx = hull.track_x;
  const parts = [];
  const add = makeAdder(parts, 'running');

  const linkT = Math.min(Math.max(TH * 0.036, AT * 0.34), TH * 0.055);
  const lugH = TH * 0.014;
  const hornH = TH * 0.020;
  const gap = TH * 0.004;

  const rWheel = TH * 0.285;
  const RW = rWheel + gap + linkT * 0.5;
  const yBottom = TH * 0.029;
  const wheelCy = yBottom + RW;

  const rIdler = TH * 0.275;
  const RI = rIdler + gap + linkT * 0.5;
  const idlerCy = yBottom + RI;

  const rSprocketBody = TH * 0.245;
  const toothH = TH * 0.042;
  const rSprocket = rSprocketBody + toothH;
  const RS = rSprocket + gap + linkT * 0.5;
  const sprocketCy = yBottom + RS;

  const rRoller = TH * 0.055;
  const RRoller = rRoller + gap + linkT * 0.5;

  const zEnd = L * 0.425;
  const yiTop = idlerCy + RI;
  const ysTop = sprocketCy + RS;

  function topLineY(z) {
    const t = (zEnd - z) / (2.0 * zEnd);
    return yiTop + (ysTop - yiTop) * t;
  }

  const n = Math.max(2, N);
  const span = L * 0.62;
  const wheelZs = [];
  for (let i = 0; i < n; i++) wheelZs.push(n > 1 ? (-span / 2.0 + span * (i / (n - 1))) : 0.0);

  const nRollers = n <= 5 ? 2 : 3;
  const gapIds = [];
  for (let k = 0; k < nRollers; k++) {
    const gi = Math.round(k * (n - 2) / Math.max(1, nRollers - 1));
    if (gapIds.indexOf(gi) === -1) gapIds.push(gi);
  }
  const rollerZs = gapIds.map((i) => (wheelZs[i] + wheelZs[i + 1]) * 0.5);

  const pts = [];
  function push(z, y) {
    if (!pts.length) { pts.push([z, y]); return; }
    const last = pts[pts.length - 1];
    if (Math.abs(last[0] - z) > 1e-9 || Math.abs(last[1] - y) > 1e-9) pts.push([z, y]);
  }

  push(-zEnd, yBottom);
  push(zEnd, yBottom);
  const arcSteps = 12;
  for (let j = 1; j <= arcSteps; j++) {
    const a = -Math.PI / 2.0 + (Math.PI * j) / arcSteps;
    push(zEnd + RI * Math.cos(a), idlerCy + RI * Math.sin(a));
  }
  const supportPts = [[zEnd, yiTop]];
  for (const rz of rollerZs.slice().sort((a, b) => b - a)) supportPts.push([rz, topLineY(rz)]);
  supportPts.push([-zEnd, ysTop]);
  const sagAmp = TH * 0.020;
  const topPts = [];
  for (let j = 0; j < supportPts.length - 1; j++) {
    const [za, ya] = supportPts[j];
    const [zb, yb] = supportPts[j + 1];
    const sub = 4;
    for (let k = 0; k < sub; k++) {
      const t = k / sub;
      topPts.push([za + (zb - za) * t, ya + (yb - ya) * t - sagAmp * Math.sin(Math.PI * t)]);
    }
  }
  topPts.push(supportPts[supportPts.length - 1]);
  for (const [z, y] of topPts) push(z, y);
  for (let j = 1; j <= arcSteps; j++) {
    const a = Math.PI / 2.0 + (Math.PI * j) / arcSteps;
    push(-zEnd + RS * Math.cos(a), sprocketCy + RS * Math.sin(a));
  }
  if (pts.length > 1) {
    const last = pts[pts.length - 1], first = pts[0];
    if (Math.abs(last[0] - first[0]) < 1e-7 && Math.abs(last[1] - first[1]) < 1e-7) pts.pop();
  }

  const loopN = pts.length;
  const segLens = [];
  for (let i = 0; i < loopN; i++) {
    const a = pts[i], b = pts[(i + 1) % loopN];
    segLens.push(hypot(b[0] - a[0], b[1] - a[1]));
  }
  const perimeter = segLens.reduce((s, v) => s + v, 0);

  function sample(s) {
    s = ((s % perimeter) + perimeter) % perimeter;
    let acc = 0.0;
    for (let i = 0; i < loopN; i++) {
      const ln = segLens[i];
      if (s <= acc + ln + 1e-12 || i === loopN - 1) {
        const t = ln > 1e-12 ? (s - acc) / ln : 0.0;
        const za = pts[i][0], ya = pts[i][1];
        const zb = pts[(i + 1) % loopN][0], yb = pts[(i + 1) % loopN][1];
        return [za + (zb - za) * t, ya + (yb - ya) * t];
      }
      acc += ln;
    }
    return pts[0];
  }

  const nLinks = Math.max(32, Math.min(56, Math.round(perimeter / (L * 0.044))));
  const pitch = perimeter / nLinks;

  const wHalf = tw * 0.47;
  const hl = pitch * 0.43;
  const tHalf = linkT * 0.5;
  const cleatHw = wHalf * 0.68;
  const hornHw = wHalf * 0.15;
  const linkPts = [];
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    linkPts.push([sx * wHalf, tHalf, sz * hl]);
    linkPts.push([sx * wHalf * 0.985, -tHalf, sz * hl * 0.94]);
    linkPts.push([sx * cleatHw, -tHalf - lugH, sz * hl * 0.60]);
    linkPts.push([sx * hornHw, tHalf + hornH, sz * hl * 0.30]);
  }
  const linkMesh = hs.hull(linkPts);

  const nTeeth = 12;
  const toothBaseR = rSprocketBody * 0.94;
  const toothLen = rSprocket - toothBaseR;
  const toothW = (2.0 * Math.PI * toothBaseR / nTeeth) * 0.55;
  const toothPts = [];
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    toothPts.push([sx * tw * 0.34, 0.0, sz * toothW * 0.50]);
    toothPts.push([sx * tw * 0.25, toothLen, sz * toothW * 0.22]);
  }
  const toothMesh = hs.hull(toothPts);

  const wheelCenters = [];
  for (const sg of [-1, 1]) {
    const side = sg > 0 ? 'R' : 'L';
    const cx = sg * tx;

    for (let i = 0; i < nLinks; i++) {
      const sm = (i + 0.5) * pitch;
      const [pz, py] = sample(sm);
      const [az, ay] = sample(sm - pitch * 0.20);
      const [bz, by] = sample(sm + pitch * 0.20);
      const tz = bz - az, ty = by - ay;
      const rx = -deg(Math.atan2(ty, tz));
      add('track_link_' + side + '_' + d2(i), linkMesh, 'frame', cx, py, pz, rx, 0, 0, 'running.track.' + side);
    }

    const gIdler = 'running.idler.' + side;
    add('track_idler_' + side, hs.cyl(rIdler, tw * 0.78, 18, null, 'x'), 'frame', cx, idlerCy, zEnd, 0, 0, 0, gIdler);
    add('track_idler_rim_' + side, hs.cyl(rIdler * 0.80, tw * 0.86, 16, null, 'x'), 'armor2', cx, idlerCy, zEnd, 0, 0, 0, gIdler);
    for (let k = 0; k < 5; k++) {
      const a = rad(90.0 + 72.0 * k);
      const dist = rIdler * 0.50;
      add('track_idler_spoke_' + side + '_' + k,
        hs.box(tw * 0.92, rIdler * 0.64, rIdler * 0.16, B * 0.35), 'armor',
        cx, idlerCy + dist * Math.cos(a), zEnd + dist * Math.sin(a), deg(a), 0, 0, gIdler);
    }
    add('track_idler_hub_' + side, hs.cyl(rIdler * 0.30, tw * 0.96, 12, null, 'x'), 'metal', cx, idlerCy, zEnd, 0, 0, 0, gIdler);
    add('track_idler_cap_' + side, hs.cyl(rIdler * 0.14, tw * 1.02, 10, null, 'x'), 'accent', cx, idlerCy, zEnd, 0, 0, 0, gIdler);

    const gSprocket = 'running.sprocket.' + side;
    add('track_sprocket_' + side, hs.cyl(rSprocketBody, tw * 0.78, 20, null, 'x'), 'frame', cx, sprocketCy, -zEnd, 0, 0, 0, gSprocket);
    add('track_sprocket_disc_' + side, hs.cyl(rSprocketBody * 0.84, tw * 0.86, 18, null, 'x'), 'armor2', cx, sprocketCy, -zEnd, 0, 0, 0, gSprocket);
    add('track_sprocket_hub_' + side, hs.cyl(rSprocketBody * 0.36, tw * 0.94, 14, null, 'x'), 'frame', cx, sprocketCy, -zEnd, 0, 0, 0, gSprocket);
    add('track_sprocket_cap_' + side, hs.cyl(rSprocketBody * 0.18, tw * 1.00, 10, null, 'x'), 'accent', cx, sprocketCy, -zEnd, 0, 0, 0, gSprocket);
    for (let k = 0; k < nTeeth; k++) {
      const a = (2.0 * Math.PI * k) / nTeeth;
      add('track_sprocket_tooth_' + side + '_' + d2(k), toothMesh, 'metal',
        cx, sprocketCy + toothBaseR * Math.cos(a), -zEnd + toothBaseR * Math.sin(a), deg(a), 0, 0, gSprocket);
    }

    const gWheel = 'running.wheel.' + side;
    wheelZs.forEach((zc, i) => {
      wheelCenters.push([cx, wheelCy, zc]);
      add('wheel_' + side + '_' + i, hs.cyl(rWheel, tw * 0.78, 20, null, 'x'), 'frame', cx, wheelCy, zc, 0, 0, 0, gWheel);
      add('wheel_rim_' + side + '_' + i, hs.cyl(rWheel * 0.80, tw * 0.86, 18, null, 'x'), 'armor2', cx, wheelCy, zc, 0, 0, 0, gWheel);
      add('wheel_hub_' + side + '_' + i, hs.cyl(rWheel * 0.34, tw * 0.94, 14, null, 'x'), 'metal', cx, wheelCy, zc, 0, 0, 0, gWheel);
      add('wheel_cap_' + side + '_' + i, hs.cyl(rWheel * 0.15, tw * 1.00, 10, null, 'x'), 'accent', cx, wheelCy, zc, 0, 0, 0, gWheel);
    });

    const gRoller = 'running.roller.' + side;
    rollerZs.forEach((rz, k) => {
      const ry = topLineY(rz) - RRoller;
      add('roller_' + side + '_' + k, hs.cyl(rRoller, tw * 0.52, 14, null, 'x'), 'frame', cx, ry, rz, 0, 0, 0, gRoller);
      add('roller_hub_' + side + '_' + k, hs.cyl(rRoller * 0.42, tw * 0.62, 10, null, 'x'), 'metal', cx, ry, rz, 0, 0, 0, gRoller);
    });

    const fenderT = Math.max(AT * 0.85, 0.025);
    add('fender_' + side, hs.box(tw * 1.10, fenderT, L * 0.965, B * 0.8), 'armor2', cx, TH - fenderT * 0.45, 0.0, 0, 0, 0, 'running.fender.' + side);

    if (SK > 0.04) {
      const skH = TH * (0.22 + 0.30 * SK);
      const skT = Math.max(AT * 0.95, 0.025);
      const skY = TH * 0.98 - skH * 0.5;
      const segLen = L * 0.245;
      [-L * 0.255, 0.0, L * 0.255].forEach((zc, k) => {
        add('skirt_' + side + '_' + k, hs.box(skT, skH, segLen, B), 'armor', sg * (W / 2.0 - skT), skY, zc, 0, 0, 0, 'running.skirt.' + side);
        add('skirt_plate_' + side + '_' + k, hs.box(skT * 0.55, skH * 0.58, segLen * 0.80, B * 0.7), 'armor2', sg * (W / 2.0 - skT * 0.35), skY + skH * 0.04, zc, 0, 0, 0, 'running.skirt.' + side);
      });
      if (SK > 0.15) {
        add('skirt_stripe_' + side, hs.box(skT * 0.30, skH * 0.18, L * 0.07, B * 0.4), 'accent', sg * (W / 2.0 - skT * 0.22), skY + skH * 0.20, 0.0, 0, 0, 0, 'running.skirt.' + side);
      }
    }
  }

  return {
    parts,
    anchors: { wheel_r: rWheel, idler_r: rIdler, sprocket_r: rSprocket, wheel_centers: wheelCenters, track_top_y: Math.max(yiTop, ysTop) + linkT * 0.5 + lugH },
  };
}

// ---------------------------------------------------------------- turret_wedge
function buildTurretWedge(P, upstream) {
  const L = P.hull_len, H = P.hull_h, AT = P.armor_thick, B = P.bevel, TS = P.turret_scale;
  const TAPER = P.wedge_taper === undefined ? 0.78 : P.wedge_taper;
  const hull = upstream.hull || {};
  const hw = hull.body_w, deckY = hull.deck_y;
  const parts = [];
  const add = makeAdder(parts, null);

  const turretZ = L * 0.02;
  const ttH = H * 0.46 * TS;
  const ttW = hw * 0.62 * TS;
  const ttL = L * 0.34 * TS;
  const ty0 = deckY - AT * 0.15;
  const tyTop = ty0 + ttH;

  const ringR = ttW * 0.43;
  add('turret_ring', hs.cyl(ringR, AT * 0.95, 24, null, 'y'), 'frame', 0, deckY + AT * 0.22, turretZ);

  const topWF = 0.78 + (TAPER - 0.78);
  const topLF = 0.80 + (TAPER - 0.78);
  const tp = [];
  const tsections = [
    [ty0 + ttH * 0.03, ttW * 1.00, ttL * 1.00],
    [ty0 + ttH * 0.48, ttW * 1.04, ttL * 1.03],
    [tyTop, ttW * topWF, ttL * topLF],
  ];
  for (const [yy, ww, ll] of tsections) {
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) tp.push([sx * ww * 0.5, yy, turretZ + sz * ll * 0.5]);
  }
  add('turret_body', hs.hull(tp), 'armor2');

  add('turret_roof', hs.box(ttW * 0.58, AT * 0.8, ttL * 0.54, B * 0.7), 'armor', 0, tyTop + AT * 0.32, turretZ - ttL * 0.05, 0, 0, 0, 'turret.roof');

  for (const sg of [-1, 1]) {
    const side = sg > 0 ? 'R' : 'L';
    const gCheek = 'turret.cheek.' + side;
    add('turret_cheek_' + side, hs.box(AT * 1.35, ttH * 0.46, ttL * 0.40, B), 'armor', sg * ttW * 0.515, ty0 + ttH * 0.46, turretZ + ttL * 0.18, 0, 0, 0, gCheek);
    const smY = ty0 + ttH * 0.50;
    const smZ = turretZ + ttL * 0.25;
    const smX = sg * (ttW * 0.48 + AT * 0.55);
    add('smoke_block_' + side, hs.box(AT * 1.3, AT * 1.05, AT * 3.2, B * 0.5), 'frame', smX, smY, smZ, 0, sg * 16.0, 0, gCheek);
    for (let k = 0; k < 3; k++) {
      add('smoke_tip_' + side + '_' + k, hs.box(AT * 1.1, AT * 0.55, AT * 0.55, B * 0.2), 'metal',
        smX + sg * AT * 0.22, smY + AT * 0.52, smZ - AT * 0.95 + k * AT * 0.95, 0, sg * 16.0, 0, gCheek);
    }
  }

  add('turret_bustle', hs.box(ttW * 0.56, ttH * 0.30, ttL * 0.20, B), 'armor2', 0, ty0 + ttH * 0.42, turretZ - ttL * 0.52, 0, 0, 0, 'turret.bustle');
  add('bustle_rack', hs.box(ttW * 0.46, AT * 0.60, ttL * 0.13, B * 0.5), 'frame', 0, ty0 + ttH * 0.60, turretZ - ttL * 0.54, 0, 0, 0, 'turret.bustle');

  const cupX = ttW * 0.20;
  const cupZ = turretZ - ttL * 0.10;
  const cupR = ttW * 0.15;
  const cupH = Math.max(AT * 1.8, ttH * 0.18);
  const cupY0 = tyTop + AT * 0.55;
  add('cupola', hs.cyl(cupR, cupH, 16, null, 'y'), 'armor2', cupX, cupY0 + cupH * 0.5, cupZ, 0, 0, 0, 'turret.roof');
  add('cupola_cap', hs.cyl(cupR * 0.82, AT * 0.65, 16, null, 'y'), 'armor', cupX, cupY0 + cupH + AT * 0.32, cupZ, 0, 0, 0, 'turret.roof');
  add('cupola_hatch', hs.box(cupR * 0.82, AT * 0.45, cupR * 0.82, B * 0.5), 'metal', cupX, cupY0 + cupH + AT * 0.78, cupZ, 0, 0, 0, 'turret.roof');
  add('cupola_vision', hs.box(cupR * 0.62, AT * 0.38, AT * 0.42, B * 0.2), 'glow', cupX, cupY0 + cupH * 0.58, cupZ + cupR * 0.88, 0, 0, 0, 'turret.roof');

  const sightX = -ttW * 0.16;
  const sightZ = turretZ + ttL * 0.22;
  const sightH = Math.max(AT * 1.35, ttH * 0.11);
  add('gunner_sight', hs.box(ttW * 0.12, sightH, ttL * 0.07, B * 0.4), 'frame', sightX, tyTop + AT * 0.55 + sightH * 0.5, sightZ, 0, 0, 0, 'turret.roof');
  add('gunner_lens', hs.box(ttW * 0.085, sightH * 0.42, AT * 0.35, B * 0.2), 'glow', sightX, tyTop + AT * 0.55 + sightH * 0.5, sightZ + ttL * 0.035 + AT * 0.22, 0, 0, 0, 'turret.roof');

  const antR = Math.max(0.015, AT * 0.10);
  const antH = H * 0.60;
  const antX = ttW * 0.29;
  const antZ = turretZ - ttL * 0.25;
  add('antenna', hs.cyl(antR, antH, 8, null, 'y'), 'frame', antX, tyTop + AT * 0.35 + antH * 0.5, antZ, 0, 0, 0, 'turret.roof');
  add('antenna_tip', hs.cyl(antR * 1.45, AT * 0.85, 8, null, 'y'), 'accent', antX, tyTop + AT * 0.35 + antH + AT * 0.35, antZ, 0, 0, 0, 'turret.roof');

  return {
    parts,
    anchors: {
      ring_r: ringR, ring_y: deckY + AT * 0.22, turret_z: turretZ,
      turret_w: ttW, turret_l: ttL, turret_h: ttH, base_y: ty0, top_y: tyTop,
      mantlet_y: ty0 + ttH * 0.51, trunnion_y: ty0 + ttH * 0.52, front_z: turretZ + ttL * 0.50,
    },
  };
}

// ---------------------------------------------------------------- turret_dome
function buildTurretDome(P, upstream) {
  const L = P.hull_len, H = P.hull_h, AT = P.armor_thick, B = P.bevel, TS = P.turret_scale;
  const BULGE = P.dome_bulge === undefined ? 0.525 : P.dome_bulge;
  const MG = P.dome_mg === undefined ? 1.0 : P.dome_mg;
  const hull = upstream.hull || {};
  const hw = hull.body_w, deckY = hull.deck_y;
  const parts = [];
  const add = makeAdder(parts, null);

  const turretZ = L * 0.02;
  const ttH = H * 0.44 * TS;
  const ttW = hw * 0.70 * TS;
  const ttL = L * 0.37 * TS;
  const ty0 = deckY - AT * 0.15;
  const tyTop = ty0 + ttH;
  const ringR = ttW * 0.42;

  add('turret_ring', hs.cyl(ringR, AT * 0.95, 24, null, 'y'), 'frame', 0, deckY + AT * 0.22, turretZ);

  function ellipseRing(rxFrac, rzFrac, y, seg) {
    seg = seg || 16;
    const out = [];
    for (let i = 0; i < seg; i++) {
      const a = (2.0 * Math.PI * i) / seg;
      out.push([rxFrac * ttW * Math.cos(a), y, turretZ + rzFrac * ttL * Math.sin(a)]);
    }
    return out;
  }

  const bd = BULGE - 0.525;
  const domeRings = [
    [0.440, 0.400, 0.02],
    [0.500 + bd * 0.55, 0.480 + bd * 0.30, 0.16],
    [BULGE, 0.510 + bd * 0.45, 0.38],
    [0.510 + bd * 0.85, 0.495 + bd * 0.35, 0.62],
    [0.470 + bd * 0.62, 0.430 + bd * 0.25, 0.83],
    [0.420, 0.350, 1.00],
  ];
  const pts = [];
  for (const [rxf, rzf, hf] of domeRings) pts.push(...ellipseRing(rxf, rzf, ty0 + ttH * hf));
  add('turret_body', hs.hull(pts), 'armor2');

  const capPts = [];
  capPts.push(...ellipseRing(0.405, 0.338, tyTop + AT * 0.02));
  capPts.push(...ellipseRing(0.360, 0.300, tyTop + AT * 0.46));
  add('turret_roof', hs.hull(capPts), 'armor', 0, 0, 0, 0, 0, 0, 'turret.roof');

  const mantY = ty0 + ttH * 0.51;
  add('mantlet_surround', hs.box(ttW * 0.52, ttH * 0.56, AT * 1.8, B * 1.1), 'armor', 0, mantY, turretZ + ttL * 0.445);

  for (const sg of [-1, 1]) {
    const side = sg > 0 ? 'R' : 'L';
    const gCheek = 'turret.cheek.' + side;
    add('dome_cheek_' + side, hs.box(ttW * 0.16, ttH * 0.42, AT * 1.6, B), 'armor', sg * ttW * 0.31, ty0 + ttH * 0.45, turretZ + ttL * 0.405, 0, 0, 0, gCheek);
  }
  for (const sg of [-1, 1]) {
    const side = sg > 0 ? 'R' : 'L';
    const gCheek = 'turret.cheek.' + side;
    add('dome_side_box_' + side, hs.box(AT * 2.0, ttH * 0.34, ttL * 0.27, B), 'armor2', sg * (ttW * 0.515 + AT * 0.35), ty0 + ttH * 0.38, turretZ - ttL * 0.14, 0, 0, 0, gCheek);
    add('dome_side_lid_' + side, hs.box(AT * 2.2, AT * 0.45, ttL * 0.22, B * 0.5), 'armor', sg * (ttW * 0.515 + AT * 0.38), ty0 + ttH * 0.38 + ttH * 0.17 + AT * 0.22, turretZ - ttL * 0.14, 0, 0, 0, gCheek);
    add('dome_side_strap_' + side, hs.box(AT * 2.25, AT * 0.30, ttL * 0.024, B * 0.2), 'accent', sg * (ttW * 0.515 + AT * 0.38), ty0 + ttH * 0.38 + ttH * 0.17 + AT * 0.48, turretZ - ttL * 0.14, 0, 0, 0, gCheek);
    const smY = ty0 + ttH * 0.58;
    const smZ = turretZ + ttL * 0.17;
    const smX = sg * (ttW * 0.525 + AT * 0.35);
    add('smoke_block_' + side, hs.box(AT * 1.2, AT * 1.0, AT * 3.6, B * 0.5), 'frame', smX, smY, smZ, 0, sg * 18.0, 0, gCheek);
    for (let k = 0; k < 4; k++) {
      add('smoke_tip_' + side + '_' + k, hs.box(AT * 1.0, AT * 0.52, AT * 0.50, B * 0.2), 'metal',
        smX + sg * AT * 0.20, smY + AT * 0.50, smZ - AT * 1.35 + k * AT * 0.90, 0, sg * 18.0, 0, gCheek);
    }
  }

  add('turret_bustle', hs.box(ttW * 0.46, ttH * 0.26, ttL * 0.18, B), 'armor2', 0, ty0 + ttH * 0.42, turretZ - ttL * 0.47, 0, 0, 0, 'turret.bustle');
  add('bustle_rack', hs.box(ttW * 0.40, AT * 0.65, ttL * 0.12, B * 0.4), 'frame', 0, ty0 + ttH * 0.30, turretZ - ttL * 0.54, 0, 0, 0, 'turret.bustle');
  for (const sg of [-1, 1]) {
    const side = sg > 0 ? 'R' : 'L';
    add('bustle_rail_' + side, hs.box(AT * 0.55, ttH * 0.14, ttL * 0.14, B * 0.3), 'metal', sg * ttW * 0.19, ty0 + ttH * 0.46, turretZ - ttL * 0.55, 0, 0, 0, 'turret.bustle');
  }

  const cupX = ttW * 0.20;
  const cupZ = turretZ - ttL * 0.10;
  const cupR = ttW * 0.155;
  const cupH = Math.max(AT * 1.9, ttH * 0.20);
  const cupY0 = tyTop + AT * 0.45;
  add('cupola', hs.cyl(cupR, cupH, 18, null, 'y'), 'armor2', cupX, cupY0 + cupH * 0.5, cupZ, 0, 0, 0, 'turret.roof');
  add('cupola_cap', hs.cyl(cupR * 0.84, AT * 0.65, 18, null, 'y'), 'armor', cupX, cupY0 + cupH + AT * 0.32, cupZ, 0, 0, 0, 'turret.roof');
  add('cupola_hatch', hs.box(cupR * 0.82, AT * 0.42, cupR * 0.82, B * 0.5), 'metal', cupX, cupY0 + cupH + AT * 0.76, cupZ, 0, 0, 0, 'turret.roof');
  [-38.0, 0.0, 38.0].forEach((angDeg, k) => {
    const ang = rad(angDeg);
    const vx = cupX + Math.sin(ang) * cupR * 0.90;
    const vz = cupZ + Math.cos(ang) * cupR * 0.90;
    add('cupola_vision_' + k, hs.box(cupR * 0.36, AT * 0.34, AT * 0.36, B * 0.2), 'glow', vx, cupY0 + cupH * 0.62, vz, 0, angDeg, 0, 'turret.roof');
  });

  const sightX = -ttW * 0.17;
  const sightZ = turretZ + ttL * 0.24;
  const sightH = Math.max(AT * 1.4, ttH * 0.12);
  add('gunner_sight', hs.box(ttW * 0.13, sightH, ttL * 0.075, B * 0.4), 'frame', sightX, tyTop + AT * 0.45 + sightH * 0.5, sightZ, 0, 0, 0, 'turret.roof');
  add('gunner_lens', hs.box(ttW * 0.09, sightH * 0.42, AT * 0.35, B * 0.2), 'glow', sightX, tyTop + AT * 0.45 + sightH * 0.5, sightZ + ttL * 0.037 + AT * 0.22, 0, 0, 0, 'turret.roof');

  if (MG > 0.04) {
    const mgS = 1.0 + (MG - 1.0) * 0.28;
    const mgX = cupX + cupR * 0.30;
    const mgY = cupY0 + cupH + AT * (0.95 + (mgS - 1.0) * 0.60);
    const mgZ = cupZ - cupR * 0.30;
    add('aa_mg_pintle', hs.cyl(AT * 0.18 * mgS, AT * 1.25 * mgS, 10, null, 'y'), 'frame', mgX, mgY, mgZ, 0, 0, 0, 'turret.roof');
    add('aa_mg_cradle', hs.box(AT * 1.3 * mgS, AT * 0.95 * mgS, AT * 1.6 * mgS, B * 0.35), 'frame', mgX, mgY + AT * (0.85 + (mgS - 1.0) * 0.50), mgZ, 0, 0, 0, 'turret.roof');
    const mgLen = ttL * 0.36 * mgS;
    add('aa_mg_barrel', hs.cyl(AT * 0.16 * mgS, mgLen, 10, null, 'z'), 'metal', mgX, mgY + AT * (1.05 + (mgS - 1.0) * 0.62), mgZ + mgLen * 0.28, -4.0, 0, 0, 'turret.roof');
    add('aa_mg_ammo', hs.box(AT * 0.95 * mgS, AT * 0.85 * mgS, AT * 1.1 * mgS, B * 0.3), 'armor2', mgX - AT * 0.70 * mgS, mgY + AT * (0.85 + (mgS - 1.0) * 0.50), mgZ - AT * 0.15 * mgS, 0, 0, 0, 'turret.roof');
  }

  const antR = Math.max(0.015, AT * 0.10);
  const antH = H * 0.58;
  const antX = ttW * 0.30;
  const antZ = turretZ - ttL * 0.27;
  add('antenna', hs.cyl(antR, antH, 8, null, 'y'), 'frame', antX, tyTop + AT * 0.35 + antH * 0.5, antZ, 0, 0, 0, 'turret.roof');
  add('antenna_tip', hs.cyl(antR * 1.45, AT * 0.85, 8, null, 'y'), 'accent', antX, tyTop + AT * 0.35 + antH + AT * 0.35, antZ, 0, 0, 0, 'turret.roof');

  return {
    parts,
    anchors: {
      ring_r: ringR, ring_y: deckY + AT * 0.22, turret_z: turretZ,
      turret_w: ttW, turret_l: ttL, turret_h: ttH, base_y: ty0, top_y: tyTop,
      mantlet_y: mantY, trunnion_y: ty0 + ttH * 0.52, front_z: turretZ + ttL * 0.50,
    },
  };
}

// ---------------------------------------------------------------- gun_smoothbore
function buildGunSmoothbore(P, upstream) {
  const W = P.hull_w, AT = P.armor_thick, B = P.bevel, TS = P.turret_scale, BL = P.barrel_len;
  const turret = upstream.turret || {};
  const ttW = turret.turret_w, ttH = turret.turret_h, ttL = turret.turret_l;
  const ty0 = turret.base_y, turretZ = turret.turret_z;
  const parts = [];
  const add = makeAdder(parts, null);

  const mantW = ttW * 0.42;
  const mantH = ttH * 0.44;
  const mantD = AT * 3.0;
  const mantY = ty0 + ttH * 0.51;
  const mantZ = turretZ + ttL * 0.48;
  add('mantlet', hs.box(mantW, mantH, mantD, B * 1.2), 'armor', 0, mantY, mantZ, 0, 0, 0, 'gun.mantlet');
  add('mantlet_cover', hs.box(mantW * 0.72, mantH * 0.38, AT * 0.8, B * 0.5), 'frame', 0, mantY + mantH * 0.26, mantZ + mantD * 0.38, 0, 0, 0, 'gun.mantlet');

  const bY = ty0 + ttH * 0.52;
  const bZ0 = turretZ + ttL * 0.50;
  const bZ1 = bZ0 + BL;
  const bR = Math.max(AT * 1.6, W * 0.032 * TS);
  const sleeveL = BL * 0.34;
  add('barrel_sleeve', hs.cyl(bR * 1.52, sleeveL, 18, null, 'z'), 'armor2', 0, bY, bZ0 + sleeveL * 0.5, 0, 0, 0, 'gun.barrel');
  add('barrel_main', hs.cyl(bR, BL, 18, null, 'z'), 'metal', 0, bY, bZ0 + BL * 0.5, 0, 0, 0, 'gun.barrel');
  const evacL = BL * 0.10;
  add('barrel_evac', hs.cyl(bR * 1.42, evacL, 18, null, 'z'), 'armor2', 0, bY, bZ0 + BL * 0.52, 0, 0, 0, 'gun.barrel');
  [0.33, 0.74, 0.91].forEach((frac, i) => {
    add('barrel_band_' + i, hs.cyl(bR * 1.26, Math.max(AT * 0.55, BL * 0.02), 18, null, 'z'), 'frame', 0, bY, bZ0 + BL * frac, 0, 0, 0, 'gun.barrel');
  });
  const muzzleL = Math.max(AT * 1.2, BL * 0.075);
  add('barrel_muzzle', hs.cyl(bR * 1.56, muzzleL, 18, null, 'z'), 'frame', 0, bY, bZ1 - muzzleL * 0.40, 0, 0, 0, 'gun.barrel');
  add('barrel_muzzle_ring', hs.cyl(bR * 1.70, AT * 0.50, 18, null, 'z'), 'accent', 0, bY, bZ1 - muzzleL * 1.05, 0, 0, 0, 'gun.barrel');
  const coaxL = BL * 0.24;
  add('coax_gun', hs.cyl(bR * 0.28, coaxL, 10, null, 'z'), 'frame', ttW * 0.16, bY + ttH * 0.12, bZ0 + coaxL * 0.5 + AT * 0.6, 0, 0, 0, 'gun.mantlet');

  return { parts, anchors: { barrel_r: bR, trunnion_y: bY, breech_z: bZ0, muzzle_z: bZ1, pitch_deg: 0.0 } };
}

// ---------------------------------------------------------------- addons_tank
function buildAddonsTank(P, upstream) {
  const L = P.hull_len, W = P.hull_w, H = P.hull_h, AT = P.armor_thick, B = P.bevel;
  const MP = P.missile_pod, DZ = P.dozer;
  const hull = upstream.hull || {};
  const turret = upstream.turret || {};
  const hw = hull.body_w, y0 = hull.belly_y;
  const ttW = turret.turret_w, ttH = turret.turret_h, ttL = turret.turret_l;
  const tyTop = turret.top_y, turretZ = turret.turret_z;
  const parts = [];
  const add = makeAdder(parts, null);
  const mounted = [];

  if (MP > 0.04) {
    const mpS = 0.62 + 0.38 * MP;
    const podW = ttW * 0.28 * mpS;
    const podH = Math.max(AT * 2.0, ttH * 0.30 * mpS);
    const podL = ttL * 0.44;
    const podX = -ttW * 0.27;
    const podY0 = tyTop + AT * 0.58;
    const podZ = turretZ - ttL * 0.10;
    add('missile_mount', hs.box(podW * 0.55, AT * 0.8, podL * 0.52, B * 0.4), 'frame', podX, podY0 + AT * 0.2, podZ);
    add('missile_pod', hs.box(podW, podH, podL, B * 1.0), 'armor2', podX, podY0 + AT * 0.55 + podH * 0.5, podZ);
    add('missile_pod_roof', hs.box(podW * 0.86, AT * 0.50, podL * 0.86, B * 0.5), 'armor', podX, podY0 + AT * 0.55 + podH + AT * 0.22, podZ);
    for (let r = 0; r < 2; r++) {
      for (let c = 0; c < 3; c++) {
        const tcx = podX + (c - 1) * podW * 0.28;
        const tcy = podY0 + AT * 0.55 + podH * (0.34 + 0.34 * r);
        for (const [nm, mat, off, wf, hf] of [
          ['ring', 'frame', AT * 0.18, 0.20, 0.22],
          ['tip', 'accent2', AT * 0.42, 0.14, 0.15],
        ]) {
          add('missile_tube_' + nm + '_' + r + '_' + c, hs.box(podW * wf, podH * hf, AT * 0.55, B * 0.2), mat,
            tcx, tcy, podZ + podL * 0.5 + off);
        }
      }
    }
    mounted.push('missile_pod');
  }

  if (DZ > 0.04) {
    const blW = Math.min(W * 0.86, hw * 0.94 * (0.78 + 0.20 * DZ));
    const blH = H * (0.28 + 0.20 * DZ);
    const blT = AT * 1.25;
    const bladeAng = -20.0;
    const ba = rad(bladeAng);
    const bladeY = y0 + H * 0.08 + blH * 0.5 * Math.cos(ba);
    const bladeZ = L * 0.50 + AT * 0.8 + L * 0.020 * DZ + blH * 0.5 * Math.sin(-ba);
    add('dozer_blade', hs.box(blW, blH, blT, B * 1.1), 'armor', 0, bladeY, bladeZ, bladeAng);
    const faceOff = blT * 0.5 + AT * 0.16;
    const faceDy = -Math.sin(ba) * faceOff;
    const faceDz = Math.cos(ba) * faceOff;
    for (const sg of [-1, 1]) {
      const side = sg > 0 ? 'R' : 'L';
      add('dozer_front_rib_' + side, hs.box(AT * 0.85, blH * 0.72, AT * 0.55, B * 0.3), 'armor2', sg * blW * 0.27, bladeY + faceDy, bladeZ + faceDz, bladeAng);
    }
    add('dozer_front_badge', hs.box(blW * 0.11, blH * 0.12, AT * 0.50, B * 0.2), 'accent', 0, bladeY + faceDy + blH * 0.02, bladeZ + faceDz, bladeAng);
    for (let k = 0; k < 3; k++) {
      const xk = [-blW * 0.28, 0.0, blW * 0.28][k];
      add('dozer_rib_' + k, hs.box(AT * 0.85, blH * 0.82, AT * 0.70, B * 0.35), 'armor2', xk, bladeY - blT * 0.20, bladeZ - blT * 0.55, bladeAng);
    }
    const nTeeth = 5;
    for (let k = 0; k < nTeeth; k++) {
      const xk = -blW * 0.38 + blW * 0.76 * (k / (nTeeth - 1));
      add('dozer_tooth_' + k, hs.box(blW * 0.075, AT * 1.35, AT * 1.2, B * 0.25), 'metal', xk, bladeY - blH * 0.46, bladeZ + blH * 0.16 + AT * 0.15, bladeAng);
    }
    for (const sg of [-1, 1]) {
      const side = sg > 0 ? 'R' : 'L';
      const ax = sg * hw * 0.27;
      const ay = y0 + H * 0.16;
      const az = L * 0.475;
      add('dozer_arm_' + side, hs.box(AT * 1.2, AT * 1.15, L * 0.075, B * 0.4), 'frame', ax, ay, az);
      add('dozer_piston_' + side, hs.cyl(Math.max(0.02, AT * 0.38), L * 0.055, 10, null, 'z'), 'metal', ax, ay + AT * 0.85, az + L * 0.008);
    }
    mounted.push('dozer');
  }

  return { parts, anchors: { mounted } };
}

// ---------------------------------------------------------------- assembly + finalize
const BUILD_ORDER = ['hull', 'running', 'turret', 'gun', 'addons'];
const OUTPUT_ORDER = ['running', 'hull', 'turret', 'gun', 'addons'];

function recipeForSlots(slots) {
  const turretOpt = slots && slots.turret === 'dome' ? 'dome' : 'wedge';
  return {
    hull: 'hull_wedge',
    running: 'running_torsion',
    turret: turretOpt === 'dome' ? 'turret_dome' : 'turret_wedge',
    gun: 'gun_smoothbore',
    addons: 'addons_tank',
  };
}

function showroomGroup(part) {
  if (part.group) return String(part.group);
  const mod = part.module || 'model';
  const nm = String(part.name || '');
  if (mod === 'addons') {
    if (nm.indexOf('missile_') === 0) return 'addon.missile';
    if (nm.indexOf('dozer_') === 0) return 'addon.dozer';
  }
  return String(mod);
}

function buildTank(rawParams, rawSlots) {
  const params = cfg.normalizeParams(rawParams);
  const slots = rawSlots && rawSlots.turret === 'dome' ? { turret: 'dome' } : { turret: 'wedge' };
  const recipe = recipeForSlots(slots);

  const results = {};
  const upstream = {};
  for (const kind of BUILD_ORDER) {
    let res;
    if (kind === 'hull') res = buildHullWedge(params);
    else if (kind === 'running') res = buildRunningTorsion(params, upstream);
    else if (kind === 'turret') res = recipe.turret === 'turret_dome' ? buildTurretDome(params, upstream) : buildTurretWedge(params, upstream);
    else if (kind === 'gun') res = buildGunSmoothbore(params, upstream);
    else res = buildAddonsTank(params, upstream);
    results[kind] = res;
    upstream[kind] = res.anchors || {};
  }

  let parts = [];
  for (const kind of OUTPUT_ORDER) {
    for (const p of results[kind].parts) {
      if (!p.module) p.module = kind;
      parts.push(p);
    }
  }

  // finalize: center X/Z, drop to y=0
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (const p of parts) {
    const pos = p.mesh.pos;
    for (let i = 0; i < pos.length; i += 3) {
      const x = pos[i], y = pos[i + 1], z = pos[i + 2];
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (y < minY) minY = y; if (y > maxY) maxY = y;
      if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
    }
  }
  const shiftX = -(minX + maxX) / 2.0;
  const shiftY = -minY;
  const shiftZ = -(minZ + maxZ) / 2.0;
  let tris = 0;
  const matsUsed = {};
  const grouped = new Map();
  const groupBounds = {};
  const partsMeta = [];
  for (let pi = 0; pi < parts.length; pi++) {
    const p = parts[pi];
    const pos = p.mesh.pos;
    let pMinX = Infinity, pMinY = Infinity, pMinZ = Infinity;
    let pMaxX = -Infinity, pMaxY = -Infinity, pMaxZ = -Infinity;
    for (let i = 0; i < pos.length; i += 3) {
      const x = pos[i] + shiftX, y = pos[i + 1] + shiftY, z = pos[i + 2] + shiftZ;
      pos[i] = x; pos[i + 1] = y; pos[i + 2] = z;
      if (x < pMinX) pMinX = x; if (x > pMaxX) pMaxX = x;
      if (y < pMinY) pMinY = y; if (y > pMaxY) pMaxY = y;
      if (z < pMinZ) pMinZ = z; if (z > pMaxZ) pMaxZ = z;
    }
    const t = pos.length / 9;
    tris += t;
    matsUsed[p.mat] = true;
    const gid = showroomGroup(p);
    p.group = gid;
    const main = cfg.mainPartOfGroup(gid);
    partsMeta.push({
      id: pi,
      name: p.name,
      group: gid,
      main: main,
      mat: p.mat,
      tris: t,
      bounds: { min: [pMinX, pMinY, pMinZ], max: [pMaxX, pMaxY, pMaxZ] },
    });
    const key = gid + '\u0001' + p.mat;
    let entry = grouped.get(key);
    if (!entry) {
      entry = { group: gid, mat: p.mat, chunks: [], ranges: [], tris: 0 };
      grouped.set(key, entry);
    }
    entry.chunks.push(pos);
    entry.ranges.push({ id: pi, name: p.name, triStart: entry.tris, tris: t });
    entry.tris += t;

    // group bounds for label anchor & highlight boxes
    let gb = groupBounds[gid];
    if (!gb) { gb = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] }; groupBounds[gid] = gb; }
    for (let i = 0; i < pos.length; i += 3) {
      const x = pos[i], y = pos[i + 1], z = pos[i + 2];
      if (x < gb.min[0]) gb.min[0] = x; if (x > gb.max[0]) gb.max[0] = x;
      if (y < gb.min[1]) gb.min[1] = y; if (y > gb.max[1]) gb.max[1] = y;
      if (z < gb.min[2]) gb.min[2] = z; if (z > gb.max[2]) gb.max[2] = z;
    }
  }

  const meshes = [];
  const groups = Array.from(new Set(parts.map((p) => p.group))).sort();
  for (const matKey of cfg.MAT_ORDER) {
    const gids = groups.filter((g) => grouped.has(g + '\u0001' + matKey));
    for (const gid of gids) {
      const entry = grouped.get(gid + '\u0001' + matKey);
      let total = 0;
      for (const c of entry.chunks) total += c.length;
      const pos = new Float32Array(total);
      let off = 0;
      for (const c of entry.chunks) { pos.set(c, off); off += c.length; }
      meshes.push({
        group: gid,
        main: cfg.mainPartOfGroup(gid),
        mat: matKey,
        pos,
        normals: hs.flatNormals(pos),
        tris: total / 9,
        ranges: entry.ranges,
      });
    }
  }

  // bounds after shift
  const sizeX = maxX - minX, sizeY = maxY - minY, sizeZ = maxZ - minZ;
  const sizeM = {
    x: cfg.roundTo(sizeX, 3),
    y: cfg.roundTo(sizeY, 3),
    z: cfg.roundTo(sizeZ, 3),
  };
  const bboxMm = {
    x: cfg.roundTo(sizeX * 1000, 1),
    y: cfg.roundTo(sizeY * 1000, 1),
    z: cfg.roundTo(sizeZ * 1000, 1),
  };
  const preset = cfg.detectPreset(params, slots.turret);
  const label = preset === 'custom' ? '自定义参数' : cfg.PRESETS[preset].label;
  const turretLabel = slots.turret === 'dome' ? '圆顶炮塔' : '楔形炮塔';

  return {
    params,
    slots,
    recipe,
    presets: preset,
    presetLabel: label,
    turretLabel,
    tris,
    verts: tris * 3,
    parts: parts.length,
    matsCount: Object.keys(matsUsed).length,
    size: sizeM,
    bboxMm,
    groups,
    groupMeshes: meshes.length,
    meshes,
    partsMeta,
    groupBounds,
    bounds: { min: [minX + shiftX, minY + shiftY, minZ + shiftZ], max: [maxX + shiftX, maxY + shiftY, maxZ + shiftZ] },
    groundY: 0,
  };
}

module.exports = { buildTank, recipeForSlots, showroomGroup };

  };
  __mods["scene/tank_scene.js"] = function (module, exports, require) {
'use strict';
/* Showroom scene controller shared by the native Douyin miniapp page and the browser dev harness.
 * It only needs a THREE namespace (scoped via @open-dy/threejs in the miniapp, or standard three in dev)
 * plus a renderer instance; no DOM assumptions.
 */
const cfg = require("core/config.js");
const paintLib = require("core/paint.js");

const PART_COLORS = {
  hull: '#8fb4e8',
  running: '#66d1e8',
  turret: '#ffc46b',
  gun: '#ff8f7a',
  addons: '#b39cff',
};

function hexFromRgb(rgb) {
  return (rgb[0] << 16) | (rgb[1] << 8) | rgb[2];
}

function makeEnvTexture(THREE) {
  // Tiny procedural equirectangular environment (64x32 RGBA) so metallic armor has reflections
  // without needing canvas 2D / HDR files in the miniapp.
  const W = 64, H = 32;
  const data = new Uint8Array(W * H * 4);
  const stops = [
    [0.0, [44, 54, 73]],
    [0.42, [139, 154, 178]],
    [0.50, [219, 226, 236]],
    [0.58, [82, 96, 120]],
    [1.0, [23, 28, 36]],
  ];
  function sampleGrad(t) {
    for (let i = 0; i < stops.length - 1; i++) {
      const a = stops[i], b = stops[i + 1];
      if (t <= b[0]) {
        const k = (t - a[0]) / (b[0] - a[0] || 1);
        return [
          a[1][0] + (b[1][0] - a[1][0]) * k,
          a[1][1] + (b[1][1] - a[1][1]) * k,
          a[1][2] + (b[1][2] - a[1][2]) * k,
        ];
      }
    }
    return stops[stops.length - 1][1];
  }
  for (let y = 0; y < H; y++) {
    const c = sampleGrad(y / (H - 1));
    for (let x = 0; x < W; x++) {
      let r = c[0], g = c[1], b = c[2];
      // bright softboxes (matches the web procedural canvas env)
      const inBox1 = x >= 8 && x <= 23 && y >= 4 && y <= 14;
      const inBox2 = x >= 42 && x <= 52 && y >= 3 && y <= 17;
      const inBox3 = x >= 27 && x <= 43 && y >= 19 && y <= 26;
      if (inBox1 || inBox2) { r = 240; g = 242; b = 246; }
      else if (inBox3) { r = 196 + (r - 100) * 0.25; g = 212 + (g - 120) * 0.2; b = 238; }
      const idx = (y * W + x) * 4;
      data[idx] = Math.max(0, Math.min(255, r));
      data[idx + 1] = Math.max(0, Math.min(255, g));
      data[idx + 2] = Math.max(0, Math.min(255, b));
      data[idx + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(data, W, H, THREE.RGBAFormat);
  tex.mapping = THREE.EquirectangularReflectionMapping;
  if (THREE.SRGBColorSpace) tex.colorSpace = THREE.SRGBColorSpace;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

function createShowroom(THREE, renderer, opts) {
  opts = opts || {};
  const state = {
    width: Math.max(1, opts.width || 1),
    height: Math.max(1, opts.height || 1),
    view: 'tq',
    shade: 'mat',
    labelsOn: true,
    highlight: null,
    paintPickId: null,
    explodeTarget: 0,
    explodeCur: 0,
    lastFramedE: 0,
    demo: null,
    loading: false,
    labelMargins: opts.labelMargins || { top: 64, bottom: 120, side: 24 },
    safeTop: (opts.safeArea && opts.safeArea.top) || 0,
    safeBottom: (opts.safeArea && opts.safeArea.bottom) || 0,
    onLabels: opts.onLabels || null,
    onExplode: opts.onExplode || null,
    onDemoEnd: opts.onDemoEnd || null,
    lastLabelKey: '',
    lastLabelAt: 0,
    lastExplodeNotify: -1,
    lastTick: 0,
    hasModel: false,
  };
  let tank = null;
  let scene, camera, modelRoot = null, meshes = [], groupObjects = {}, labels = [], groupBoxes = {};
  let floorGroup = null, grid = null, selLine = null;
  let paintState = paintLib.defaultPaint();
  let partsMeta = [];
  let partsById = {};
  let fit = { size: new THREE.Vector3(1, 1, 1), frame: null, dist: 3, center: new THREE.Vector3(0, 0.6, 0) };
  const clayMat = new THREE.MeshStandardMaterial({ color: 0xc9ccd1, roughness: 0.64, metalness: 0.0, side: THREE.DoubleSide });
  const wireMat = new THREE.MeshBasicMaterial({ color: 0x8cc8ff, wireframe: true, transparent: true, opacity: 0.86, side: THREE.DoubleSide });
  const tmpV = new THREE.Vector3();
  const tmpV2 = new THREE.Vector3();
  const tmpBox = new THREE.Box3();
  const raycaster = new THREE.Raycaster();
  const ndc = new THREE.Vector2();

  renderer.setPixelRatio(Math.min(opts.dpr || 1, 2));
  renderer.setSize(state.width, state.height, false);
  if (THREE.SRGBColorSpace) renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.06;
  renderer.setClearColor(0x000000, 0);

  scene = new THREE.Scene();
  scene.background = null;
  try {
    const envTex = makeEnvTexture(THREE);
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envRT = pmrem.fromEquirectangular(envTex);
    scene.environment = envRT.texture;
    if ('environmentIntensity' in scene) scene.environmentIntensity = 0.92;
    envTex.dispose();
    pmrem.dispose();
  } catch (err) {
    // Environment reflections are a nice-to-have; direct lights still illuminate the tank.
    if (typeof console !== 'undefined' && console.warn) console.warn('[tank] env skipped:', err && err.message);
  }
  scene.add(new THREE.HemisphereLight(0xffffff, 0x262c38, 1.12));
  const keyLight = new THREE.DirectionalLight(0xfff6ea, 2.35);
  keyLight.position.set(2.4, 4.2, 3.4);
  scene.add(keyLight);
  const rimLight = new THREE.DirectionalLight(0xb8d4ff, 1.45);
  rimLight.position.set(-3.0, 2.0, -2.4);
  scene.add(rimLight);
  const fillLight = new THREE.DirectionalLight(0xffffff, 0.7);
  fillLight.position.set(-1.8, 0.8, 2.8);
  scene.add(fillLight);

  camera = new THREE.PerspectiveCamera(32, state.width / state.height, 0.02, 400);
  camera.position.set(0.7, 0.7, 2.6);
  function applyProjection() {
    const safeH = Math.max(120, state.height - state.safeTop - state.safeBottom);
    const shiftY = (state.safeBottom - state.safeTop) / 2;
    camera.aspect = state.width / state.height;
    camera.setViewOffset(state.width, state.height, 0, shiftY, state.width, state.height);
    camera.updateProjectionMatrix();
  }
  applyProjection();

  selLine = new THREE.LineSegments(
    new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1)),
    new THREE.LineBasicMaterial({ color: 0xffb04d, depthTest: false, transparent: true, opacity: 0.9 }),
  );
  selLine.visible = false;
  selLine.renderOrder = 20;
  scene.add(selLine);

  function disposeObject(obj) {
    if (!obj) return;
    obj.traverse((o) => {
      if (o.geometry && o.geometry.dispose) o.geometry.dispose();
      if (o.material) {
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        for (const m of mats) if (m && m.dispose && m !== clayMat && m !== wireMat) m.dispose();
      }
    });
  }

  function clearModel() {
    if (modelRoot) {
      scene.remove(modelRoot);
      disposeObject(modelRoot);
      modelRoot = null;
    }
    meshes = [];
    groupObjects = {};
    groupBoxes = {};
    labels = [];
    state.highlight = null;
    state.paintPickId = null;
    selLine.visible = false;
  }

  function hexInt(hex) {
    const h = paintLib.normHex(hex);
    return h ? parseInt(h.slice(1), 16) : 0x888888;
  }

  function makeMaterial(matKey, mat, hexOverride) {
    const spec = mat || cfg.MATERIALS[matKey] || cfg.MATERIALS.armor;
    const defHex = paintLib.DEFAULT_HEX[matKey] || '#888888';
    const hex = paintLib.normHex(hexOverride) || defHex;
    const colorHex = hexInt(hex);
    const params = {
      color: colorHex,
      metalness: spec.metallic,
      roughness: spec.roughness,
      side: THREE.DoubleSide,
      envMapIntensity: 1.0,
    };
    if (spec.glow) {
      const isDefaultGlow = hex === defHex;
      params.emissive = isDefaultGlow ? hexFromRgb([30, 130, 168]) : colorHex;
      params.emissiveIntensity = isDefaultGlow ? 0.55 : 0.85;
    }
    return new THREE.MeshStandardMaterial(params);
  }

  function setFloor(sizeX, sizeZ) {
    if (grid) { scene.remove(grid); grid.geometry.dispose(); grid.material.dispose(); grid = null; }
    if (floorGroup) { scene.remove(floorGroup); disposeObject(floorGroup); floorGroup = null; }
    const span = Math.max(1, Math.max(sizeX, sizeZ));
    floorGroup = new THREE.Group();
    const gsize = Math.ceil(span * 1.85);
    const gdiv = Math.max(10, Math.min(44, Math.round(gsize * 1.1)));
    const ghelp = new THREE.GridHelper(gsize, gdiv, 0x4c6a92, 0x1d2c3f);
    ghelp.position.y = 0.003;
    ghelp.material.transparent = true;
    ghelp.material.opacity = 0.30;
    floorGroup.add(ghelp);
    for (const rr of [[0.235, 0.003], [0.315, 0.0022], [0.405, 0.0014]]) {
      const r = Math.ceil(span * 2.15) * rr[0];
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(r, r + Math.max(0.018, rr[1]), 128),
        new THREE.MeshBasicMaterial({ color: 0x7aa6da, transparent: true, opacity: 0.26, side: THREE.DoubleSide, depthWrite: false, toneMapped: false }),
      );
      ring.rotation.x = -Math.PI / 2;
      ring.position.y = 0.004;
      floorGroup.add(ring);
    }
    scene.add(floorGroup);
  }

  function buildLabels() {
    labels = [];
    for (const def of cfg.LABEL_DEFS) {
      let gid = null;
      if (Array.isArray(def.gid)) {
        for (const c of def.gid) { if (groupBoxes[c]) { gid = c; break; } }
      } else if (groupBoxes[def.gid]) gid = def.gid;
      if (!gid || !groupBoxes[gid]) continue;
      const b = groupBoxes[gid];
      const anchor = new THREE.Vector3(
        (b.min[0] + b.max[0]) / 2 + def.off[0],
        b.min[1] + (b.max[1] - b.min[1]) * def.frac + def.off[1],
        (b.min[2] + b.max[2]) / 2 + def.off[2],
      );
      labels.push({ key: def.key, main: def.main, label: def.label, gid, anchor, color: PART_COLORS[def.main] || '#9fc2f0' });
    }
  }

  function showroomFrame(e) {
    const t = Math.max(0, Math.min(1, e));
    const sx = fit.size.x, sy = fit.size.y, sz = fit.size.z;
    return {
      x: sx + 0.86 + (2.86 - 0.86) * t,
      y: sy + 0.44 + (2.20 - 0.44) * t,
      z: sz + 0.46 + (1.55 - 0.46) * t,
    };
  }
  function showroomCenterY(e) {
    return fit.size.y * 0.48 + 0.28 * Math.max(0, Math.min(1, e));
  }
  function viewDistance(view) {
    const f = fit.frame || { x: fit.size.x, y: fit.size.y, z: fit.size.z };
    const fov = (camera.fov * Math.PI) / 180;
    const aspect = Math.max(0.35, state.width / Math.max(1, state.height));
    const safeH = Math.max(120, state.height - state.safeTop - state.safeBottom);
    const vRatio = state.height / safeH;
    let w = f.x, h = f.y;
    if (view === 'side') { w = f.z * 1.16; h = f.y; }
    else if (view === 'top') { w = f.x * 1.16; h = f.z; }
    else if (view === 'front') { w = f.x * 1.16; h = f.y; }
    else if (view === 'tq') {
      w = Math.max(f.x, f.z * 0.85, f.x * 0.72 + f.z * 0.66) * 0.90;
      h = f.y * 1.0;
    } else { w = f.x * 1.10; h = f.y * 1.0; }
    const distV = (h * vRatio * 1.12 / 2) / Math.tan(fov / 2);
    const distH = (w * 1.0 / 2) / (Math.tan(fov / 2) * aspect);
    return Math.max(distV, distH) * 0.97;
  }

  function setCameraFromDir(dirVec, dist, center) {
    camera.position.copy(center).addScaledVector(dirVec, dist);
    camera.near = Math.max(0.01, dist * 0.008);
    camera.far = Math.max(120, dist * 22);
    camera.updateProjectionMatrix();
    camera.lookAt(center);
  }

  function applyShowroomFraming(e, initialView) {
    if (!tank) return;
    fit.frame = showroomFrame(e);
    fit.center.set(0, showroomCenterY(e), 0);
    const dist = viewDistance(initialView || state.view);
    fit.dist = dist;
    let dir;
    if (initialView) {
      dir = new THREE.Vector3(...cfg.VIEW_DIRS[initialView]).normalize();
    } else {
      dir = camera.position.clone().sub(fit.center);
      if (dir.lengthSq() < 1e-6) dir = new THREE.Vector3(...cfg.VIEW_DIRS[state.view]);
      dir.normalize();
      // keep the current orbit direction but never dive under the floor
      if (state.view !== 'top' && dir.y < 0.02) { dir.y = 0.02; dir.normalize(); }
    }
    setCameraFromDir(dir, dist * (state.view === 'top' ? 1.06 : 1.0), fit.center);
    state.lastFramedE = e;
  }

  function setView(name) {
    if (!tank) return;
    state.view = name || 'tq';
    fit.frame = showroomFrame(state.explodeCur);
    fit.center.set(0, showroomCenterY(state.explodeCur), 0);
    fit.dist = viewDistance(state.view);
    const dir = new THREE.Vector3(...(cfg.VIEW_DIRS[state.view] || cfg.VIEW_DIRS.tq)).normalize();
    setCameraFromDir(dir, fit.dist * (state.view === 'top' ? 1.06 : 1.0), fit.center);
    state.lastFramedE = state.explodeCur;
  }

  function refreshHighlightMat() {
    for (const o of meshes) {
      const m = o.userData.origMat;
      if (!m || !m.emissive) continue;
      const on = !!state.highlight && o.userData.main === state.highlight;
      if (on && state.shade === 'mat') {
        m.emissive.setHex(0xff8f35);
        m.emissiveIntensity = 0.24;
        m.toneMapped = false;
      } else {
        if (o.userData.baseEmissive) m.emissive.copy(o.userData.baseEmissive);
        m.emissiveIntensity = o.userData.baseEmissiveIntensity;
        m.toneMapped = o.userData.baseToneMapped;
      }
    }
  }

  function applyShade() {
    for (const o of meshes) {
      if (state.shade === 'wire') o.material = wireMat;
      else if (state.shade === 'clay') o.material = clayMat;
      else o.material = o.userData.origMat;
    }
    refreshHighlightMat();
  }

  function setShade(mode) {
    state.shade = mode === 'clay' || mode === 'wire' ? mode : 'mat';
    applyShade();
  }

  function updateSelection() {
    if (!tank) { selLine.visible = false; return; }
    if (state.paintPickId !== null && state.paintPickId !== undefined) {
      const pm = partsById[String(state.paintPickId)];
      if (pm && pm.bounds) {
        const b = pm.bounds;
        const off = cfg.explodeVec(pm.group);
        const e = state.explodeCur;
        const dx = off[0] * e, dy = off[1] * e, dz = off[2] * e;
        selLine.position.set(
          (b.min[0] + b.max[0]) / 2 + dx,
          (b.min[1] + b.max[1]) / 2 + dy,
          (b.min[2] + b.max[2]) / 2 + dz,
        );
        selLine.scale.set(
          Math.max(0.05, b.max[0] - b.min[0] + 0.10),
          Math.max(0.05, b.max[1] - b.min[1] + 0.10),
          Math.max(0.05, b.max[2] - b.min[2] + 0.10),
        );
        selLine.visible = true;
        return;
      }
    }
    if (!state.highlight) { selLine.visible = false; return; }
    let any = false;
    const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    const e = state.explodeCur;
    for (const gid of Object.keys(groupBoxes)) {
      if (cfg.mainPartOfGroup(gid) !== state.highlight) continue;
      const b = groupBoxes[gid];
      const off = cfg.explodeVec(gid);
      const dx = off[0] * e, dy = off[1] * e, dz = off[2] * e;
      for (let k = 0; k < 3; k++) {
        const lo = b.min[k] + [dx, dy, dz][k];
        const hi = b.max[k] + [dx, dy, dz][k];
        if (lo < min[k]) min[k] = lo;
        if (hi > max[k]) max[k] = hi;
      }
      any = true;
    }
    if (!any) { selLine.visible = false; return; }
    const cx = (min[0] + max[0]) / 2, cy = (min[1] + max[1]) / 2, cz = (min[2] + max[2]) / 2;
    selLine.position.set(cx, cy, cz);
    selLine.scale.set(Math.max(0.05, max[0] - min[0] + 0.14), Math.max(0.05, max[1] - min[1] + 0.14), Math.max(0.05, max[2] - min[2] + 0.14));
    selLine.visible = true;
  }

  function setHighlight(key) {
    state.highlight = key || null;
    refreshHighlightMat();
    updateSelection();
  }

  function applyExplodeToMeshes() {
    const e = state.explodeCur;
    for (const o of meshes) {
      const v = o.userData.off;
      o.position.set(v[0] * e, v[1] * e, v[2] * e);
    }
  }

  function computeLabels(now) {
    if (!state.onLabels) return;
    camera.updateMatrixWorld();
    if (camera.matrixWorldInverse) camera.matrixWorldInverse.copy(camera.matrixWorld).invert();
    const out = [];
    if (state.labelsOn && state.explodeCur > 0.025 && labels.length) {
      const w = state.width, h = state.height;
      const m = state.labelMargins;
      const items = [];
      for (const lb of labels) {
        const go = groupObjects[lb.gid];
        const off = cfg.explodeVec(lb.gid);
        tmpV.set(lb.anchor.x + off[0] * state.explodeCur, lb.anchor.y + off[1] * state.explodeCur, lb.anchor.z + off[2] * state.explodeCur).project(camera);
        if (tmpV.z <= -1 || tmpV.z >= 1) continue;
        const x = (tmpV.x * 0.5 + 0.5) * w;
        const y = (-tmpV.y * 0.5 + 0.5) * h;
        if (x <= m.side || x >= w - m.side || y <= m.top || y >= h - m.bottom) continue;
        items.push({ lb, x, y });
      }
      items.sort((a, b) => a.y - b.y);
      const placed = [];
      for (const it of items) {
        let y = it.y;
        for (let k = 0; k < 8; k++) {
          const hit = placed.find((p) => Math.abs(p.x - it.x) < 96 && Math.abs(p.y - y) < 26);
          if (!hit) break;
          y = hit.y + 27;
        }
        if (y > h - m.bottom - 12) continue;
        placed.push({ x: it.x, y });
        out.push({ key: it.lb.key, main: it.lb.main, label: it.lb.label, color: it.lb.color, x: Math.round(it.x * 10) / 10, y: Math.round(y * 10) / 10, visible: true });
      }
    }
    const key = out.map((o) => o.key + ':' + Math.round(o.x / 2) + ':' + Math.round(o.y / 2)).join('|');
    if (key !== state.lastLabelKey && now - state.lastLabelAt >= 70) {
      state.lastLabelKey = key;
      state.lastLabelAt = now || 0;
      state.onLabels(out);
    }
  }

  function rebuildMeshes(usePaint) {
    if (!tank) return;
    paintState = paintLib.normalizePaint(usePaint || paintState);
    if (modelRoot) {
      scene.remove(modelRoot);
      disposeObject(modelRoot);
      modelRoot = null;
    }
    meshes = [];
    modelRoot = new THREE.Group();
    const grouped = new Map();
    for (const src of tank.meshes) {
      const ranges = src.ranges || [{ id: null, name: '', triStart: 0, tris: src.tris }];
      for (const r of ranges) {
        const meta = r.id !== null && r.id !== undefined ? partsById[String(r.id)] : null;
        const hex = meta ? paintLib.effectivePartHex(paintState, meta) : paintLib.effectiveMatHex(paintState, src.mat);
        const key = src.group + '\u0001' + src.mat + '\u0001' + hex;
        let e = grouped.get(key);
        if (!e) {
          e = { group: src.group, main: src.main, mat: src.mat, hex: hex, posChunks: [], nrmChunks: [], ranges: [], tris: 0 };
          grouped.set(key, e);
        }
        const a0 = r.triStart * 9;
        const a1 = (r.triStart + r.tris) * 9;
        e.posChunks.push(src.pos.subarray(a0, a1));
        e.nrmChunks.push(src.normals.subarray(a0, a1));
        e.ranges.push({ id: r.id, name: r.name, triStart: e.tris, tris: r.tris });
        e.tris += r.tris;
      }
    }
    for (const e of grouped.values()) {
      let total = 0;
      for (const c of e.posChunks) total += c.length;
      const pos = new Float32Array(total);
      const nrm = new Float32Array(total);
      let off = 0;
      for (let i = 0; i < e.posChunks.length; i++) {
        pos.set(e.posChunks[i], off);
        nrm.set(e.nrmChunks[i], off);
        off += e.posChunks[i].length;
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      geo.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
      geo.computeBoundingSphere();
      const mat = makeMaterial(e.mat, cfg.MATERIALS[e.mat], e.hex);
      const mesh = new THREE.Mesh(geo, mat);
      mesh.frustumCulled = false;
      const spec = cfg.MATERIALS[e.mat];
      mesh.userData = {
        group: e.group,
        main: e.main,
        matKey: e.mat,
        origMat: mat,
        baseEmissive: mat.emissive ? mat.emissive.clone() : null,
        baseEmissiveIntensity: mat.emissiveIntensity,
        baseToneMapped: mat.toneMapped,
        isGlow: !!(spec && spec.glow),
        off: cfg.explodeVec(e.group),
        ranges: e.ranges,
      };
      modelRoot.add(mesh);
      meshes.push(mesh);
    }
    scene.add(modelRoot);
    applyExplodeToMeshes();
    applyShade();
    refreshHighlightMat();
  }

  function setPaint(usePaint) {
    if (!tank) {
      paintState = paintLib.normalizePaint(usePaint);
      return;
    }
    paintState = paintLib.normalizePaint(usePaint);
    const pickId = state.paintPickId;
    rebuildMeshes(paintState);
    state.paintPickId = pickId;
    updateSelection();
  }

  function setPaintPick(partId) {
    state.paintPickId = (partId === null || partId === undefined) ? null : partId;
    updateSelection();
  }

  function setModel(result, usePaint) {
    clearModel();
    tank = result;
    partsMeta = result.partsMeta || [];
    partsById = {};
    for (const pm of partsMeta) partsById[String(pm.id)] = pm;
    if (usePaint !== undefined) paintState = paintLib.normalizePaint(usePaint);
    else paintState = paintLib.normalizePaint(paintState);
    groupObjects = {};
    for (const md of result.meshes) {
      if (!groupObjects[md.group]) groupObjects[md.group] = md.group;
    }
    groupBoxes = result.groupBounds;
    fit.size.set(result.size.x, result.size.y, result.size.z);
    setFloor(result.size.x, result.size.z);
    buildLabels();
    // Reset explode target only on first load; param rebuilds keep current explode setting.
    if (state.explodeTarget == null) state.explodeTarget = 0;
    state.explodeCur = state.explodeTarget;
    rebuildMeshes(paintState);
    fit.frame = showroomFrame(state.explodeCur);
    fit.center.set(0, showroomCenterY(state.explodeCur), 0);
    if (!state.hasModel) {
      setView(state.view);
    } else {
      applyShowroomFraming(state.explodeCur, null);
    }
    state.hasModel = true;
    updateSelection();
    state.lastLabelKey = '';
  }

  function setExplodeTarget(pct) {
    const v = Math.max(0, Math.min(100, Number(pct) || 0));
    state.explodeTarget = v / 100;
    if (state.demo) state.demo = null;
  }

  function cancelDemo() { state.demo = null; }

  function startDemo() {
    if (state.demo) { cancelDemo(); return false; }
    state.demo = { start: Date.now(), from: state.explodeTarget };
    return true;
  }

  function smoothstep(t) { t = Math.max(0, Math.min(1, t)); return t * t * (3 - 2 * t); }

  function updateDemo(now) {
    if (!state.demo) return;
    const t = now - state.demo.start;
    const from = state.demo.from;
    let target;
    if (t < 1600) target = from + (1 - from) * smoothstep(t / 1600);
    else if (t < 2800) target = 1;
    else if (t < 4000) target = 1 - smoothstep((t - 2800) / 1200);
    else target = 0;
    state.explodeTarget = target;
    if (t >= 4000) {
      state.explodeTarget = 0;
      state.demo = null;
      if (state.onDemoEnd) state.onDemoEnd();
    }
  }

  function tick(now) {
    now = now || Date.now();
    updateDemo(now);
    const dtRaw = state.lastTick ? (now - state.lastTick) / 1000 : 0.016;
    const dt = Math.max(0.001, Math.min(0.05, dtRaw));
    state.lastTick = now;
    const k = 1 - Math.exp(-dt * 11);
    if (Math.abs(state.explodeTarget - state.explodeCur) > 0.0004) state.explodeCur += (state.explodeTarget - state.explodeCur) * k;
    else state.explodeCur = state.explodeTarget;
    if (tank) {
      if (Math.abs(state.explodeCur - state.lastFramedE) > 1e-4) applyShowroomFraming(state.explodeCur, null);
      applyExplodeToMeshes();
      if (state.highlight || state.paintPickId !== null) updateSelection();
      computeLabels(now);
      const shown = Math.round(state.explodeCur * 100);
      if (state.onExplode && shown !== state.lastExplodeNotify) {
        state.lastExplodeNotify = shown;
        state.onExplode(shown / 100, shown);
      }
    }
    renderer.render(scene, camera);
  }

  function rotateBy(dx, dy) {
    if (!tank) return;
    const offset = tmpV.copy(camera.position).sub(fit.center);
    const r = offset.length();
    if (r < 1e-5) return;
    let theta = Math.atan2(offset.x, offset.z); // azimuth
    let phi = Math.acos(Math.max(-1, Math.min(1, offset.y / r))); // polar from +Y
    theta -= dx * 0.0065;
    phi -= dy * 0.0065;
    const minPhi = 0.02, maxPhi = Math.PI * 0.495;
    phi = Math.max(minPhi, Math.min(maxPhi, phi));
    tmpV2.set(Math.sin(phi) * Math.sin(theta), Math.cos(phi), Math.sin(phi) * Math.cos(theta));
    setCameraFromDir(tmpV2, r, fit.center);
  }

  function zoomBy(factor) {
    if (!tank) return;
    const dir = tmpV.copy(camera.position).sub(fit.center);
    const r = dir.length();
    if (r < 1e-5) return;
    dir.normalize();
    const minR = Math.max(0.08, fit.dist * 0.10);
    const maxR = Math.max(fit.dist * 6.5, minR + 0.1);
    const nr = Math.max(minR, Math.min(maxR, r * factor));
    setCameraFromDir(dir, nr, fit.center);
  }

  function rayHit(clientX, clientY) {
    if (!tank || !meshes.length) return null;
    ndc.x = (clientX / state.width) * 2 - 1;
    ndc.y = -(clientY / state.height) * 2 + 1;
    camera.updateMatrixWorld();
    raycaster.setFromCamera(ndc, camera);
    const hits = raycaster.intersectObjects(meshes, false);
    return hits.length ? hits[0] : null;
  }

  function pick(clientX, clientY) {
    const h = rayHit(clientX, clientY);
    return h && h.object && h.object.userData ? (h.object.userData.main || null) : null;
  }

  function pickPart(clientX, clientY) {
    const h = rayHit(clientX, clientY);
    if (!h || !h.object || !h.object.userData) return null;
    const ranges = h.object.userData.ranges || [];
    const fi = typeof h.faceIndex === 'number' ? h.faceIndex : -1;
    let meta = null;
    if (fi >= 0) {
      for (const r of ranges) {
        if (fi >= r.triStart && fi < r.triStart + r.tris) {
          meta = partsById[String(r.id)];
          break;
        }
      }
    }
    if (!meta && ranges.length) meta = partsById[String(ranges[0].id)];
    if (!meta) return null;
    const spec = cfg.MATERIALS[meta.mat];
    return {
      id: meta.id,
      name: meta.name,
      group: meta.group,
      main: meta.main,
      mat: meta.mat,
      matLabel: spec ? spec.label : meta.mat,
      hex: paintLib.effectivePartHex(paintState, meta),
    };
  }

  function resize(w, h, dpr) {
    state.width = Math.max(1, w);
    state.height = Math.max(1, h);
    if (dpr) renderer.setPixelRatio(Math.min(dpr, 2));
    renderer.setSize(state.width, state.height, false);
    applyProjection();
    if (tank) applyShowroomFraming(state.explodeCur, null);
  }

  function setSafeArea(top, bottom) {
    state.safeTop = Math.max(0, top || 0);
    state.safeBottom = Math.max(0, bottom || 0);
    state.labelMargins.top = state.safeTop + 12;
    state.labelMargins.bottom = state.safeBottom + 18;
    applyProjection();
    if (tank) applyShowroomFraming(state.explodeCur, null);
  }

  function dispose() {
    clearModel();
    if (grid) { scene.remove(grid); grid.geometry.dispose(); grid.material.dispose(); }
    if (floorGroup) { scene.remove(floorGroup); disposeObject(floorGroup); }
    clayMat.dispose(); wireMat.dispose();
    selLine.geometry.dispose(); selLine.material.dispose();
  }

  return {
    state, scene, camera, renderer,
    get model() { return tank; },
    get meshes() { return meshes; },
    setModel, setView, setShade, setHighlight, setExplodeTarget,
    setPaint, setPaintPick, pickPart,
    startDemo, cancelDemo, tick, rotateBy, zoomBy, pick, resize, setSafeArea, dispose,
  };
}

module.exports = { createShowroom, PART_COLORS };

  };
  window.TankBundle = { core: __req('core/tank.js'), cfg: __req('core/config.js'), paint: __req('core/paint.js'), scene: __req('scene/tank_scene.js') };
})();