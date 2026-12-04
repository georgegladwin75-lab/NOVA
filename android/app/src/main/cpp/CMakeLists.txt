cmake_minimum_required(VERSION 3.22.1)
project(nova_llama_jni LANGUAGES C CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)

set(NOVA_JNI_LIB_DIR "${CMAKE_CURRENT_SOURCE_DIR}/../jniLibs/${ANDROID_ABI}")
set(NOVA_INCLUDE_DIR "${CMAKE_CURRENT_SOURCE_DIR}/include")

foreach(required_lib ggml-base ggml-cpu ggml llama)
    if(NOT EXISTS "${NOVA_JNI_LIB_DIR}/lib${required_lib}.so")
        message(FATAL_ERROR "Missing native runtime library: ${NOVA_JNI_LIB_DIR}/lib${required_lib}.so")
    endif()
endforeach()

add_library(ggml-base SHARED IMPORTED)
set_target_properties(ggml-base PROPERTIES IMPORTED_LOCATION "${NOVA_JNI_LIB_DIR}/libggml-base.so")
add_library(ggml-cpu SHARED IMPORTED)
set_target_properties(ggml-cpu PROPERTIES IMPORTED_LOCATION "${NOVA_JNI_LIB_DIR}/libggml-cpu.so")
add_library(ggml SHARED IMPORTED)
set_target_properties(ggml PROPERTIES IMPORTED_LOCATION "${NOVA_JNI_LIB_DIR}/libggml.so")
add_library(llama SHARED IMPORTED)
set_target_properties(llama PROPERTIES IMPORTED_LOCATION "${NOVA_JNI_LIB_DIR}/libllama.so")

add_library(nova_llama_jni SHARED nova_llama_jni.cpp)
target_include_directories(nova_llama_jni PRIVATE "${NOVA_INCLUDE_DIR}")
target_compile_options(nova_llama_jni PRIVATE -Wno-deprecated-declarations)
target_link_libraries(nova_llama_jni PRIVATE llama ggml ggml-cpu ggml-base log)
