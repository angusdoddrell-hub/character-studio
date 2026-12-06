"""Check that CUDA 13 NVRTC can find its builtins and compile without a GPU."""
import ctypes

ctypes.CDLL("libnvrtc-builtins.so.13.0")
nvrtc = ctypes.CDLL("libnvrtc.so.13")
program = ctypes.c_void_p()
nvrtc.nvrtcCreateProgram.argtypes = [ctypes.POINTER(ctypes.c_void_p), ctypes.c_char_p, ctypes.c_char_p, ctypes.c_int, ctypes.c_void_p, ctypes.c_void_p]
nvrtc.nvrtcCompileProgram.argtypes = [ctypes.c_void_p, ctypes.c_int, ctypes.POINTER(ctypes.c_char_p)]
nvrtc.nvrtcGetProgramLogSize.argtypes = [ctypes.c_void_p, ctypes.POINTER(ctypes.c_size_t)]
nvrtc.nvrtcGetProgramLog.argtypes = [ctypes.c_void_p, ctypes.c_char_p]
nvrtc.nvrtcDestroyProgram.argtypes = [ctypes.POINTER(ctypes.c_void_p)]
status = nvrtc.nvrtcCreateProgram(ctypes.byref(program), b'extern "C" __global__ void check(float *x) { x[0] += 1.0f; }', b"check.cu", 0, None, None)
if status:
    raise RuntimeError(f"NVRTC could not create its test program: {status}")
try:
    options = (ctypes.c_char_p * 1)(b"--gpu-architecture=compute_120")
    status = nvrtc.nvrtcCompileProgram(program, len(options), options)
    if status:
        size = ctypes.c_size_t()
        nvrtc.nvrtcGetProgramLogSize(program, ctypes.byref(size))
        log = ctypes.create_string_buffer(size.value or 1)
        nvrtc.nvrtcGetProgramLog(program, log)
        raise RuntimeError(f"NVRTC test compilation failed ({status}): {log.value.decode(errors='replace')}")
finally:
    nvrtc.nvrtcDestroyProgram(ctypes.byref(program))
print("CUDA 13 NVRTC builtins and Blackwell compilation: OK")
